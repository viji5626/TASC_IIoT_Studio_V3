"""
jev_decision.calibration — Calibrated Uncertainty, Conformal Sets & Adaptive Routing
====================================================================================
Clean Python port of core Apache-2.0 calibration & decision-gating designs from:
  - NandhaKishorM/laya (`laya/confidence.py`, `laya/vega.py`)
  - ollaya-dev/ollaya (`crates/ollaya-decision/src/calibration.rs`)

Provides:
  1. Numerically stable temperature-scaled softmax with NaN/Inf/bool safety guards.
  2. Bucketed + entropy-adaptive temperature scaling (`von-entropy-length-v1`).
  3. Calibrated metrics:
       - `answer_confidence`  : calibrated top probability max(p)
       - `jev_confidence`     : (K * max(p) - 1) / (K - 1) or ordinal score distance
       - `entropy_confidence` : 1 - H(p) / ln(K)
  4. Conformal `prediction_set` at configurable coverage (default 90%, alpha=0.10)
     plus deterministic `abstain` and `route` ("auto" vs "review") gating.
  5. Lightweight JSON-backed `CalibrationMemory` for per-field feedback learning.
"""

from __future__ import annotations

import json
import math
import os
import threading
import time
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

TEMP_MIN = 0.05
TEMP_MAX = 10.0

# Baseline per-bucket temperatures inspired by ollaya calibration.rs
DEFAULT_BUCKET_TEMPS: Dict[str, float] = {
    "choice:2": 1.15,
    "choice:3-5": 1.20,
    "choice:6-10": 1.25,
    "choice:11+": 1.30,
    "score:2": 1.10,
    "score:3-5": 1.15,
    "score:6-10": 1.20,
    "noul:2": 1.10,
}

# Model-family temperature priors for open-weight logit calibration
MODEL_TEMP_PRIORS: Tuple[Tuple[str, float], ...] = (
    ("jev-style", 0.827865),  # Exact release_config temperature from jev_style.rs
    ("jevk5", 1.0),
    ("lfm2", 1.35),           # Sharp 1.2B instruct logprobs soften gracefully at ~1.35
    ("phi4-mini", 1.25),
    ("qwen2.5", 1.20),
    ("qwen3.5", 1.15),
    ("gemma", 1.25),
)


def finite_float(value: Any, default: float = 0.0) -> float:
    """Refuse bool/NaN/Inf safely so corrupt floats cannot bypass confidence gates."""
    if isinstance(value, bool):
        return default
    try:
        num = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return num if math.isfinite(num) else default


def clamp_temperature(value: Any, lo: float = TEMP_MIN, hi: float = TEMP_MAX) -> float:
    num = finite_float(value, 1.0)
    if num <= 0.0:
        return 1.0
    return max(lo, min(hi, num))


def temp_bucket(qtype: str, k: int) -> str:
    norm_type = (qtype or "choice").lower()
    if norm_type in ("enum", "choice"):
        norm_type = "choice"
    elif norm_type in ("boolean", "noul"):
        norm_type = "noul"
    else:
        norm_type = "score"

    if k <= 2:
        size = "2"
    elif k <= 5:
        size = "3-5"
    elif k <= 10:
        size = "6-10"
    else:
        size = "11+"
    return f"{norm_type}:{size}"


def model_temperature_prior(model_name: str = "") -> float:
    low = (model_name or "").lower()
    for needle, temp in MODEL_TEMP_PRIORS:
        if needle in low:
            return temp
    return 1.15


def adaptive_temperature(
    qtype: str,
    num_options: int,
    raw_logits: Sequence[float],
    state_tokens: int = 0,
    model_name: str = "",
    learned_multiplier: float = 1.0,
) -> float:
    """
    Compute bucket + entropy + length conditioned temperature (`von-entropy-length-v1`).
    """
    bucket_t = DEFAULT_BUCKET_TEMPS.get(temp_bucket(qtype, num_options), 1.20)
    prior_t = model_temperature_prior(model_name)

    # Blend bucket baseline with model family prior
    base_t = 0.5 * bucket_t + 0.5 * prior_t

    # Compute unscaled Shannon entropy ratio H / ln(K) on valid finite logits
    k = max(len(raw_logits), 1)
    if k >= 2:
        clean = [finite_float(z, -20.0) for z in raw_logits]
        mx = max(clean)
        exps = [math.exp(max(-40.0, min(0.0, z - mx))) for z in clean]
        z_sum = sum(exps) or 1.0
        probs = [e / z_sum for e in exps]
        entropy = -sum(p * math.log(p) for p in probs if p > 1e-12)
        norm_h = max(0.0, min(1.0, entropy / math.log(k)))

        # If model logits are ultra-spiky (norm_h < 0.08) on an instruct model,
        # gently raise T so runner-up signal remains visible instead of collapsing to 99.99%.
        # If logits are overly flat (norm_h > 0.80), gently sharpen toward informative separation.
        if "jev-style" in (model_name or "").lower():
            entropy_adj = -0.10 if norm_h > 0.78 else 0.0
        elif norm_h < 0.08:
            entropy_adj = 0.25
        elif norm_h > 0.85:
            entropy_adj = -0.15
        else:
            entropy_adj = 0.0

        len_adj = 0.04 * math.log10(max(state_tokens, 10)) / 4.0 if state_tokens > 0 else 0.0
        temp = base_t + entropy_adj + len_adj
    else:
        temp = 1.0

    temp *= clamp_temperature(learned_multiplier, 0.55, 2.0)
    return round(clamp_temperature(temp, 0.40, 3.5), 4)


def softmax_logits(logits_by_choice: Mapping[str, float], temperature: float = 1.0) -> Dict[str, float]:
    """Stable temperature-scaled softmax returning normalized finite probabilities."""
    if not logits_by_choice:
        return {}
    t = clamp_temperature(temperature, 0.05, 10.0)
    scaled = {k: finite_float(v, -20.0) / t for k, v in logits_by_choice.items()}
    mx = max(scaled.values())
    exps = {k: math.exp(max(-60.0, min(0.0, v - mx))) for k, v in scaled.items()}
    total = sum(exps.values())
    if total <= 0.0 or not math.isfinite(total):
        u = round(1.0 / len(scaled), 6)
        return {k: u for k in scaled}
    return {k: round(v / total, 6) for k, v in exps.items()}


def jev_confidence_score(
    probs: Mapping[str, float],
    qtype: str = "choice",
    ordered_choices: Optional[Sequence[str]] = None,
) -> float:
    """
    TypeSafe Jev confidence formula (`laya/confidence.py`):
      - choice / noul : (K * max(p) - 1) / (K - 1)
      - score         : max(0, 1 - sum_i(p_i * |i - mode|) / (K - 1))
    """
    k = len(probs)
    if k < 2:
        return 1.0
    norm_type = (qtype or "choice").lower()
    if norm_type == "score" and ordered_choices and len(ordered_choices) == k:
        vec = [max(0.0, finite_float(probs.get(c, 0.0), 0.0)) for c in ordered_choices]
        s = sum(vec)
        if s <= 0.0:
            return 0.0
        vec = [v / s for v in vec]
        mode_idx = max(range(k), key=lambda idx: vec[idx])
        expected_dist = sum(vec[i] * abs(i - mode_idx) for i in range(k))
        return round(max(0.0, min(1.0, 1.0 - expected_dist / (k - 1))), 4)

    p_max = max(max(0.0, finite_float(v, 0.0)) for v in probs.values())
    val = (k * p_max - 1.0) / (k - 1.0)
    return round(max(0.0, min(1.0, val)), 4)


def entropy_confidence_score(probs: Mapping[str, float]) -> float:
    """`1 - H(p) / ln(K)` from Laya."""
    k = len(probs)
    if k < 2:
        return 1.0
    vals = [max(0.0, finite_float(v, 0.0)) for v in probs.values()]
    total = sum(vals)
    if total <= 0.0:
        return 0.0
    norm = [v / total for v in vals if v > 0.0]
    h = -sum(p * math.log(p) for p in norm)
    return round(max(0.0, min(1.0, 1.0 - h / math.log(k))), 4)


def conformal_prediction_set(
    probs: Mapping[str, float],
    alpha: float = 0.10,
) -> List[str]:
    """
    Smallest cumulative probability set reaching `>= (1 - alpha)` coverage.
    With alpha=0.10, a singleton prediction set means >= 90% probability mass on
    one answer; >= 2 entries signals genuine ambiguity requiring review.
    """
    if not probs:
        return []
    target = max(0.50, min(0.99, 1.0 - finite_float(alpha, 0.10)))
    ordered = sorted(probs.items(), key=lambda kv: kv[1], reverse=True)
    chosen: List[str] = []
    cum = 0.0
    for label, p in ordered:
        chosen.append(label)
        cum += max(0.0, finite_float(p, 0.0))
        if cum >= target:
            break
    return chosen


def evaluate_field_uncertainty(
    probs: Mapping[str, float],
    qtype: str = "choice",
    ordered_choices: Optional[Sequence[str]] = None,
    alpha: float = 0.10,
    min_confidence: float = 0.58,
) -> Dict[str, Any]:
    """
    Compute full uncertainty & conformal routing decision for one field:
      - `answer_confidence`
      - `jev_confidence`
      - `entropy_confidence`
      - `prediction_set`
      - `margin`
      - `abstain`
      - `route`: "auto" | "review"
      - `route_reason`: concise explanation
    """
    if not probs:
        return {
            "answer_confidence": 0.0,
            "jev_confidence": 0.0,
            "entropy_confidence": 0.0,
            "prediction_set": [],
            "margin": 0.0,
            "abstain": True,
            "route": "review",
            "route_reason": "empty probability distribution",
        }

    ordered = sorted(
        ((k, max(0.0, finite_float(v, 0.0))) for k, v in probs.items()),
        key=lambda kv: kv[1],
        reverse=True,
    )
    top_p = ordered[0][1]
    second_p = ordered[1][1] if len(ordered) > 1 else 0.0
    margin = round(max(0.0, top_p - second_p), 4)

    pset = conformal_prediction_set(dict(ordered), alpha=alpha)
    jev_c = jev_confidence_score(dict(ordered), qtype=qtype, ordered_choices=ordered_choices)
    ent_c = entropy_confidence_score(dict(ordered))

    k = len(ordered)
    min_req = min(min_confidence, 0.50) if k >= 8 else min_confidence
    abstain = bool(top_p < max(0.36, 1.35 / max(k, 2)) or (len(pset) >= 2 and margin < 0.14))

    reasons: List[str] = []
    if abstain:
        reasons.append(f"close margin ({top_p * 100:.1f}% vs {second_p * 100:.1f}%)")
    if len(pset) > 1:
        reasons.append(f"90% conformal set holds {len(pset)} options")
    if top_p < min_req:
        reasons.append(f"top confidence {top_p * 100:.1f}% < {min_req * 100:.0f}% gate")

    route = "review" if reasons else "auto"
    route_reason = (
        "; ".join(reasons)
        if reasons
        else f"conformal singleton ({top_p * 100:.1f}%, jev {jev_c * 100:.1f}%)"
    )

    return {
        "answer_confidence": round(top_p, 4),
        "jev_confidence": jev_c,
        "entropy_confidence": ent_c,
        "prediction_set": pset,
        "margin": margin,
        "abstain": abstain,
        "route": route,
        "route_reason": route_reason,
    }


class CalibrationMemory:
    """
    Lightweight local JSON calibration & operator-feedback store.
    Stores confirmed SCADA diagnoses without external commercial dependencies:
      - Learns per-model/field temperature multipliers from operator confirmations.
      - Supplies up to 2 compact verified plant exemplars matching current context tokens.
    """

    def __init__(self, path: Optional[str] = None):
        if path is None:
            path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".calibration_state.json")
        self.path = path
        self._lock = threading.Lock()
        self._data: Dict[str, Any] = {
            "version": 1,
            "temp_multipliers": {},
            "feedback_count": 0,
            "exemplars": [],
        }
        self._load()

    def _load(self) -> None:
        try:
            if os.path.isfile(self.path):
                with open(self.path, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict):
                    self._data.update(loaded)
        except Exception:
            pass

    def _save(self) -> None:
        try:
            tmp = f"{self.path}.tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self._data, f, indent=2)
            os.replace(tmp, self.path)
        except Exception:
            pass

    def get_multiplier(self, model_name: str, field_name: str) -> float:
        key = f"{(model_name or 'default').lower()}::{field_name}"
        return clamp_temperature(self._data.get("temp_multipliers", {}).get(key, 1.0), 0.55, 2.0)

    def record_feedback(
        self,
        model_name: str,
        field_name: str,
        confirmed_label: str,
        predicted_probs: Optional[Mapping[str, float]] = None,
        context_summary: str = "",
        asset_hint: str = "",
    ) -> Dict[str, Any]:
        """Update temperature multiplier smoothly and store a compact exemplar."""
        with self._lock:
            mkey = f"{(model_name or 'default').lower()}::{field_name}"
            mults = self._data.setdefault("temp_multipliers", {})
            cur = clamp_temperature(mults.get(mkey, 1.0), 0.55, 2.0)

            if predicted_probs and confirmed_label in predicted_probs:
                p_gold = max(0.01, finite_float(predicted_probs[confirmed_label], 0.5))
                top_label = max(predicted_probs, key=lambda k: finite_float(predicted_probs[k], 0.0))
                if top_label != confirmed_label and p_gold < 0.40:
                    # Overconfident wrong call -> raise T to widen uncertainty
                    cur = min(1.85, round(cur * 1.08, 4))
                elif top_label == confirmed_label and p_gold < 0.72:
                    # Correct but hesitant -> gently sharpen T
                    cur = max(0.65, round(cur * 0.96, 4))
            mults[mkey] = cur

            if context_summary:
                exemplars: List[Dict[str, Any]] = self._data.setdefault("exemplars", [])
                sig_words = sorted({
                    w for w in (asset_hint + " " + context_summary).upper().replace("-", "_").split()
                    if len(w) >= 3 and any(c.isalnum() for c in w)
                })[:16]
                exemplars.append({
                    "field": field_name,
                    "label": confirmed_label,
                    "asset": asset_hint[:40],
                    "keywords": sig_words,
                    "summary": context_summary[:180],
                    "ts": int(time.time()),
                })
                # Keep newest 60 verified plant exemplars
                if len(exemplars) > 60:
                    self._data["exemplars"] = exemplars[-60:]

            self._data["feedback_count"] = int(self._data.get("feedback_count", 0)) + 1
            self._save()
            return {"multiplier": cur, "feedback_count": self._data["feedback_count"]}

    def relevant_exemplars(self, context: str, field_names: Sequence[str], limit: int = 2) -> List[str]:
        """Retrieve brief verified SCADA precedents overlapping tokens in `context`."""
        exemplars = self._data.get("exemplars") or []
        if not exemplars or not context:
            return []
        ctx_tokens = {
            w.strip(".,:;()[]{}\"'").upper()
            for w in context.replace("-", "_").split()
            if len(w) >= 3
        }
        field_set = set(field_names)
        scored: List[Tuple[int, Dict[str, Any]]] = []
        for ex in exemplars:
            if ex.get("field") not in field_set:
                continue
            kw = set(ex.get("keywords") or [])
            overlap = len(ctx_tokens & kw)
            if ex.get("asset") and ex["asset"].upper() in context.upper():
                overlap += 3
            if overlap >= 2:
                scored.append((overlap, ex))
        scored.sort(key=lambda item: item[0], reverse=True)
        out: List[str] = []
        for _, ex in scored[:limit]:
            out.append(f"{ex['field']}={ex['label']} (precedent: {ex.get('summary', '')[:90]})")
        return out


_SHARED_CALIBRATION_MEMORY: Optional[CalibrationMemory] = None


def get_calibration_memory() -> CalibrationMemory:
    global _SHARED_CALIBRATION_MEMORY
    if _SHARED_CALIBRATION_MEMORY is None:
        _SHARED_CALIBRATION_MEMORY = CalibrationMemory()
    return _SHARED_CALIBRATION_MEMORY
