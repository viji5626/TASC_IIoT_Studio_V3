"""
jev_decision.client — Unified Jev / Laya / Ollaya Decision Client
================================================================
Provides fast, calibrated, conformal-gated constrained decisions across:
  - Ollaya (`http://127.0.0.1:11435` `/api/decide`) — 1-pass GGUF & ONNX models
  - OpenAI-compatible Single-Token Logit Readout (`lmstudio` :1234 / `ollama` :11434)
    using Ollaya `llm-logits-v1` + `cygnet` option-letter prompting + Stage-1->Stage-2
    causal chaining + adaptive temperature & conformal `prediction_set` routing
  - Laya non-autoregressive ONNX / PyTorch (`pip install laya`)
  - llama-server `/v1/decision` (`http://127.0.0.1:8085`)
  - Compact structured JSON chat fallback when an endpoint omits `logprobs`
"""

import json
import math
import time
import socket
import re
import logging
import urllib.request
import urllib.error
import urllib.parse
from dataclasses import dataclass, field
from typing import Dict, Any, List, Optional, Tuple, Union

from .schema import DecisionSchema, DecisionField
from .calibration import (
    adaptive_temperature,
    evaluate_field_uncertainty,
    finite_float,
    get_calibration_memory,
    softmax_logits,
)

_log = logging.getLogger("Audit")
_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class _LogprobsUnsupported(Exception):
    """Internal signal when an OpenAI-compatible server omits token logprobs."""


@dataclass
class JevResult:
    """Result of a calibrated constrained decision."""
    answers: Dict[str, Any]
    probabilities: Dict[str, Dict[str, float]] = field(default_factory=dict)
    confidence: Dict[str, float] = field(default_factory=dict)
    latency_ms: float = 0.0
    backend: str = "unknown"
    usage: Dict[str, Any] = field(default_factory=dict)
    raw: Dict[str, Any] = field(default_factory=dict)
    jev_confidence: Dict[str, float] = field(default_factory=dict)
    entropy_confidence: Dict[str, float] = field(default_factory=dict)
    prediction_sets: Dict[str, List[str]] = field(default_factory=dict)
    routes: Dict[str, str] = field(default_factory=dict)
    route_reasons: Dict[str, str] = field(default_factory=dict)
    overall_route: str = "auto"
    temperatures: Dict[str, float] = field(default_factory=dict)

    def get(self, key: str, default: Any = None) -> Any:
        return self.answers.get(key, default)

    def __getitem__(self, key: str) -> Any:
        return self.answers[key]

    def __repr__(self) -> str:
        return (
            f"<JevResult backend={self.backend} route={self.overall_route} "
            f"latency={self.latency_ms:.2f}ms answers={self.answers}>"
        )


def _finalize_uncertainty_metrics(
    probs_map: Dict[str, Dict[str, float]],
    answers: Dict[str, Any],
    schema: DecisionSchema,
    existing_routes: Optional[Dict[str, str]] = None,
    existing_psets: Optional[Dict[str, List[str]]] = None,
    existing_reasons: Optional[Dict[str, str]] = None,
) -> Tuple[Dict[str, float], Dict[str, float], Dict[str, float], Dict[str, List[str]], Dict[str, str], Dict[str, str], str]:
    """Compute calibrated confidence, Jev score, entropy, conformal set & route across fields."""
    conf_map: Dict[str, float] = {}
    jev_map: Dict[str, float] = {}
    ent_map: Dict[str, float] = {}
    pset_map: Dict[str, List[str]] = {}
    route_map: Dict[str, str] = {}
    reason_map: Dict[str, str] = {}

    for fname, fdef in schema.fields.items():
        probs = probs_map.get(fname) or ({answers[fname]: 1.0} if fname in answers else {})
        qtype = fdef.field_type
        if qtype in ("enum", "choice"):
            qtype = "choice"
        elif qtype in ("boolean", "noul"):
            qtype = "noul"
        metrics = evaluate_field_uncertainty(
            probs=probs,
            qtype=qtype,
            ordered_choices=fdef.choices,
        )
        conf_map[fname] = metrics["answer_confidence"]
        jev_map[fname] = metrics["jev_confidence"]
        ent_map[fname] = metrics["entropy_confidence"]
        pset_map[fname] = (
            existing_psets[fname]
            if existing_psets and fname in existing_psets and existing_psets[fname]
            else metrics["prediction_set"]
        )
        route_map[fname] = (
            existing_routes[fname]
            if existing_routes and fname in existing_routes and existing_routes[fname] in ("auto", "review")
            else metrics["route"]
        )
        reason_map[fname] = (
            existing_reasons[fname]
            if existing_reasons and fname in existing_reasons and existing_reasons[fname]
            else metrics["route_reason"]
        )

    overall_route = "review" if any(r == "review" for r in route_map.values()) else "auto"
    return conf_map, jev_map, ent_map, pset_map, route_map, reason_map, overall_route


class JevClient:
    """
    High-performance calibrated decision client for Jev / Laya / Ollaya mode.

    Args:
        mode (str): "auto" | "ollaya" | "server" | "local" | "fallback" | "laya"
        provider (str): "auto" | "ollaya" | "laya" | "native_gguf" | "ollama" | "lmstudio"
        server_url (str, optional): Base URL (defaults automatically based on provider).
        model_id (str): Model name for LLM/Ollaya requests (default "default").
        local_model_path (str, optional): Path or HF repo for local PyTorch engine.
        timeout (float): Request timeout in seconds (default 25.0).
        laya_model (str): Laya checkpoint — "english" | "multilingual" | "typed-decisions" | "auto"
        laya_device (str): Device for Laya — "cpu" | "cuda" | "mps" | "xpu" (default "cpu")
        laya_preload (bool): Preload all Laya checkpoints at init for zero-latency routing.
    """

    DEFAULT_PROVIDER_URLS = {
        "ollaya": "http://127.0.0.1:11435",
        "jevos": "http://127.0.0.1:8017",
        "native_gguf": "http://127.0.0.1:8085",
        "ollama": "http://127.0.0.1:11434",
        "lmstudio": "http://127.0.0.1:1234",
    }

    @staticmethod
    def _normalize_url(url: str) -> str:
        """Strip trailing /v1 and rewrite `localhost` to `127.0.0.1` (avoids 2s/req Windows IPv6 ::1 stall)."""
        clean = (url or "").strip().rstrip("/")
        if clean.endswith("/v1"):
            clean = clean[:-3]
        if "://localhost" in clean:
            clean = clean.replace("://localhost", "://127.0.0.1", 1)
        return clean

    def __init__(
        self,
        mode: str = "auto",
        server_url: Optional[str] = None,
        provider: str = "auto",
        model_id: str = "default",
        local_model_path: Optional[str] = None,
        timeout: float = 25.0,
        laya_model: str = "auto",
        laya_device: str = "cpu",
        laya_preload: bool = False,
    ):
        self.provider = provider.lower() if provider else "auto"
        if server_url is None:
            if self.provider in self.DEFAULT_PROVIDER_URLS:
                self.server_url = self.DEFAULT_PROVIDER_URLS[self.provider]
            else:
                self.server_url = "http://127.0.0.1:8085"
        else:
            self.server_url = self._normalize_url(server_url)

        self.mode = mode
        self.model_id = model_id
        self.local_model_path = local_model_path
        self.timeout = timeout
        self._local_engine = None

        # Laya System-1 engine settings
        self.laya_model = laya_model    # "english" | "multilingual" | "typed-decisions" | "auto"
        self.laya_device = laya_device
        self.laya_preload = laya_preload
        self._laya_router = None        # lazy-loaded on first use

        # If provider is explicitly laya OR preload requested, init the router now
        if self.provider == "laya" or laya_preload:
            self._init_laya_router()


    def _is_port_open(self, url: str, timeout: float = 0.6) -> bool:
        try:
            parsed = urllib.parse.urlparse(url)
            host = parsed.hostname or "localhost"
            port = parsed.port or (443 if parsed.scheme == "https" else 80)
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except Exception:
            return False

    def _is_server_reachable(self) -> bool:
        """Fast TCP check to see if the server port is open without hanging."""
        return self._is_port_open(self.server_url, timeout=0.8)

    _BACKEND_CACHE_SEC = 5.0

    @property
    def backend(self) -> str:
        # Explicit chat / ollaya / jevos providers must report their own backend instead of masking as Laya
        if getattr(self, "provider", "auto") == "ollaya":
            return "ollaya"
        if getattr(self, "provider", "auto") == "jevos":
            return "jevos"
        if getattr(self, "provider", "auto") in ("ollama", "lmstudio"):
            return f"{self.provider}-logits"
        if getattr(self, "provider", "auto") == "native_gguf":
            return "native_gguf"
        # Network probes cost up to ~1.8 s; health checks poll this, so cache briefly
        import time as _time
        cached = getattr(self, "_backend_cache", None)
        now = _time.monotonic()
        if cached and now - cached[0] < self._BACKEND_CACHE_SEC:
            return cached[1]
        if self._is_port_open(self.DEFAULT_PROVIDER_URLS["ollaya"], 0.4):
            result = "ollaya"
        elif self._is_port_open(self.DEFAULT_PROVIDER_URLS["jevos"], 0.4):
            result = "jevos"
        elif getattr(self, "_laya_router", None) is not None and getattr(self, "_laya_usable", True):
            result = "laya"
        elif self._laya_available():
            result = "laya"
        elif self._is_server_reachable():
            result = "native_gguf"
        else:
            chat_url = self._find_chat_server()
            if chat_url:
                tag = "ollama" if ":11434" in chat_url else ("lmstudio" if ":1234" in chat_url else "chat")
                result = f"{tag}-logits({chat_url})"
            elif getattr(self, "_local_engine", None) is not None:
                result = "local_pytorch"
            else:
                result = "fallback"
        self._backend_cache = (now, result)
        return result

    # Local OpenAI-compatible servers tried (in order) when no dedicated decision server is up
    CHAT_FALLBACK_URLS = ["http://127.0.0.1:1234", "http://127.0.0.1:11434"]

    def _find_chat_server(self) -> Optional[str]:
        """Return the first reachable local chat server (LM Studio, then Ollama) with usable models, or None."""
        first_open: Optional[str] = None
        for url in self.CHAT_FALLBACK_URLS:
            if self._is_port_open(url, timeout=0.5):
                if first_open is None:
                    first_open = url
                if self._list_server_models(url):
                    return url
        return first_open

    def decide(
        self,
        context: str,
        decisions: Union[dict, DecisionSchema],
        instructions: str = "",
        temperature: float = 1.0,
    ) -> JevResult:
        """Execute a single decision request across all fields."""
        results = self.decide_batch(
            contexts=[context],
            decisions=decisions,
            instructions=instructions,
            temperature=temperature,
        )
        return results[0]

    def decide_batch(
        self,
        contexts: List[str],
        decisions: Union[dict, DecisionSchema],
        instructions: str = "",
        temperature: float = 1.0,
    ) -> List[JevResult]:
        """Execute batched decision requests against a single schema."""
        if not isinstance(decisions, DecisionSchema):
            decisions = DecisionSchema(decisions)

        server_alive = self._is_server_reachable()

        if self.mode == "ollaya" or self.provider == "ollaya":
            if not server_alive:
                raise ConnectionError(f"Ollaya server is not running at {self.server_url} (expected port 11435).")
            return self._decide_ollaya(contexts, decisions, instructions, temperature)
        elif self.mode == "jevos" or self.provider == "jevos":
            if not server_alive:
                raise ConnectionError(f"jevos server is not running at {self.server_url} (expected port 8017).")
            return self._decide_jevos(contexts, decisions, instructions)
        elif self.mode == "server" or self.provider == "native_gguf":
            if not server_alive:
                raise ConnectionError(f"Server is not running at {self.server_url}. Launch with demos\\start_server.bat")
            return self._decide_server(contexts, decisions, instructions)
        elif self.mode == "local":
            return self._decide_local(contexts, decisions, instructions, temperature)
        elif self.mode == "fallback" or self.provider in ("ollama", "lmstudio"):
            if server_alive:
                return self._decide_fast_chat(contexts, decisions, instructions, base_url=self.server_url)
            chat_url = self._find_chat_server()
            if chat_url:
                return self._decide_fast_chat(contexts, decisions, instructions, base_url=chat_url)
            if self._is_port_open(self.DEFAULT_PROVIDER_URLS["ollaya"], 0.4):
                return self._decide_ollaya(contexts, decisions, instructions, temperature)
            if self._is_port_open(self.DEFAULT_PROVIDER_URLS["jevos"], 0.4):
                return self._decide_jevos(contexts, decisions, instructions)
            if self._laya_available():
                return self._decide_laya(contexts, decisions, instructions)
            raise ConnectionError(
                f"Configured provider '{self.provider}' is not reachable at {self.server_url} "
                "and no fallback LM Studio/Ollama/Ollaya/jevos server was found."
            )
        elif self.mode == "laya" or self.provider == "laya":
            return self._decide_laya(contexts, decisions, instructions)
        else:  # "auto" — Ollaya -> jevos -> Laya -> llama-server -> Single-Token Logits -> PyTorch
            if self._is_port_open(self.DEFAULT_PROVIDER_URLS["ollaya"], 0.4):
                try:
                    return self._decide_ollaya(contexts, decisions, instructions, temperature)
                except Exception:
                    pass

            if self._is_port_open(self.DEFAULT_PROVIDER_URLS["jevos"], 0.4):
                try:
                    return self._decide_jevos(contexts, decisions, instructions)
                except Exception:
                    pass

            if self._laya_available():
                try:
                    return self._decide_laya(contexts, decisions, instructions)
                except Exception:
                    pass

            if server_alive:
                try:
                    return self._decide_server(contexts, decisions, instructions)
                except Exception:
                    return self._decide_fast_chat(contexts, decisions, instructions, base_url=self.server_url)

            chat_url = self._find_chat_server()
            if chat_url:
                return self._decide_fast_chat(contexts, decisions, instructions, base_url=chat_url)

            if self.local_model_path:
                return self._decide_local(contexts, decisions, instructions, temperature)

            raise ConnectionError(
                f"No backend available. Server not running at {self.server_url}.\n"
                "Options:\n"
                "  1. Start Ollaya (:11435), jevos (:8017), LM Studio (:1234), or Ollama (:11434)\n"
                "  2. pip install laya          (no server needed, ~33ms)\n"
                "  3. Start llama-server:       demos\\start_server.bat"
            )


    # -------------------------------------------------------------------------
    # Backend 1: llama-server /decision and /v1/decision
    # -------------------------------------------------------------------------
    def _decide_server(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
    ) -> List[JevResult]:
        schema_dict = {}
        for name, field_def in schema.fields.items():
            schema_dict[name] = {
                "type": "enum",
                "description": field_def.description or name,
                "enum": field_def.choices,
            }

        payload = {
            "contexts": contexts,
            "schema": schema_dict,
            "mode": "auto",
            "cache_prompt": True,
        }
        if instructions:
            payload["instructions"] = instructions

        data = json.dumps(payload).encode("utf-8")
        endpoints = [f"{self.server_url}/v1/decision", f"{self.server_url}/decision"]
        last_error = None

        for endpoint in endpoints:
            t0 = time.perf_counter()
            req = urllib.request.Request(
                endpoint,
                data=data,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with JevClient._open_url(req, timeout=self.timeout) as resp:
                    total_elapsed_ms = (time.perf_counter() - t0) * 1000.0
                    body = json.loads(resp.read().decode("utf-8"))
                    return self._parse_server_response(body, schema, total_elapsed_ms)
            except Exception as e:
                last_error = e
                continue

        raise ConnectionError(f"Failed to call decision endpoint on {self.server_url}: {last_error}")

    def _parse_server_response(
        self,
        body: dict,
        schema: DecisionSchema,
        total_elapsed_ms: float,
    ) -> List[JevResult]:
        results = []
        raw_results = body.get("results", [])
        timings = body.get("timings", {})
        server_total_ms = timings.get("total_ms", total_elapsed_ms)

        for item in raw_results:
            decision = item.get("decision", {})
            fields_meta = item.get("fields", {})

            probs_map = {}
            conf_map = {}
            for fname, fmeta in fields_meta.items():
                if isinstance(fmeta, dict):
                    conf_map[fname] = float(fmeta.get("prob", 1.0))
                    if "probs" in fmeta and fname in schema.fields:
                        cands = schema.fields[fname].choices
                        p_list = fmeta["probs"]
                        if len(cands) == len(p_list):
                            probs_map[fname] = {cands[i]: float(p_list[i]) for i in range(len(cands))}
                        else:
                            probs_map[fname] = {fmeta.get("winner", ""): float(fmeta.get("prob", 1.0))}
                    else:
                        probs_map[fname] = {str(decision.get(fname)): float(fmeta.get("prob", 1.0))}

            res = JevResult(
                answers=decision,
                probabilities=probs_map,
                confidence=conf_map,
                latency_ms=server_total_ms / max(len(raw_results), 1),
                backend="llama-server-decision",
                usage=item.get("usage", body.get("usage", {})),
                raw=item,
            )
            results.append(res)
        return results

    # -------------------------------------------------------------------------
    # Backend 2: Local PyTorch engine
    # -------------------------------------------------------------------------
    def _decide_local(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
        temperature: float,
    ) -> List[JevResult]:
        try:
            import sys
            import os
            engine_dir = self.local_model_path or "D:/MY APPS/jevtest/Qwen-2.5-1B-RLCD"
            if os.path.exists(engine_dir) and engine_dir not in sys.path:
                sys.path.insert(0, engine_dir)

            from core.engine_torch import run_parallel_generation_torch
            from core.schema import StructuredSchema, AttributeField
        except ImportError as e:
            raise RuntimeError(f"Local PyTorch engine not found or dependencies missing: {e}")

        attrs = {}
        for fname, fdef in schema.fields.items():
            attrs[fname] = AttributeField(
                name=fname,
                choices=fdef.choices,
                description=fdef.description or fname,
            )
        structured_schema = StructuredSchema(attributes=attrs)

        results = []
        for ctx in contexts:
            full_ctx = f"{instructions}\n{ctx}".strip() if instructions else ctx
            t0 = time.perf_counter()
            engine_out = run_parallel_generation_torch(
                context=full_ctx,
                schema=structured_schema,
                temperature=temperature,
            )
            lat_ms = (time.perf_counter() - t0) * 1000.0

            parsed = engine_out.get("parsed_json", {})
            telemetry = engine_out.get("field_telemetry", {})

            probs_map = {}
            conf_map = {}
            for fname, meta in telemetry.items():
                conf_map[fname] = float(meta.get("confidence", 1.0))
                probs_map[fname] = meta.get("distribution", {})

            results.append(
                JevResult(
                    answers=parsed,
                    probabilities=probs_map,
                    confidence=conf_map,
                    latency_ms=engine_out.get("latency_ms", lat_ms),
                    backend="local-torch-rlcd",
                    raw=engine_out,
                )
            )
        return results

    # -------------------------------------------------------------------------
    # Backend 3: Ollaya (:11435) & jevos (:8017) TypeSafe /v1/systemone Backends
    # -------------------------------------------------------------------------
    def _parse_typesafe_systemone_response(
        self,
        raw_body: dict,
        schema: DecisionSchema,
        backend_label: str,
        elapsed_ms: float,
    ) -> JevResult:
        """Parse TypeSafe Jev / Ollaya / jevos JSON answer envelope into JevResult."""
        if isinstance(raw_body.get("total_duration"), (int, float)) and raw_body["total_duration"] > 0:
            elapsed_ms = float(raw_body["total_duration"]) / 1_000_000.0
        elif isinstance(raw_body.get("latency_ms"), (int, float)) and raw_body["latency_ms"] > 0:
            elapsed_ms = float(raw_body["latency_ms"])

        answers: Dict[str, Any] = {}
        probs_map: Dict[str, Dict[str, float]] = {}
        laya_routes: Dict[str, str] = {}
        laya_psets: Dict[str, List[str]] = {}
        laya_reasons: Dict[str, str] = {}
        raw_answers = raw_body.get("answers", {}) or {}
        laya_block = ((raw_body.get("laya") or {}).get("answers")) or {}

        for fname, fdef in schema.fields.items():
            ans = raw_answers.get(fname)
            if not isinstance(ans, dict):
                continue
            if "choice" in ans:
                answers[fname] = str(ans["choice"])
                raw_p = ans.get("probabilities") or {}
                total = sum(finite_float(v, 0.0) for v in raw_p.values()) or 1.0
                probs_map[fname] = {k: round(finite_float(v, 0.0) / total, 6) for k, v in raw_p.items()}
            elif "score" in ans:
                choices = fdef.choices or []
                dist = ans.get("distribution") or {}
                s_val = finite_float(ans.get("score"), 0.0)
                idx = max(0, min(int(round(s_val)), max(len(choices) - 1, 0)))
                answers[fname] = choices[idx] if choices else str(s_val)
                if dist and choices:
                    probs_map[fname] = {
                        choices[int(k)]: round(finite_float(v, 0.0), 6)
                        for k, v in dist.items()
                        if str(k).isdigit() and 0 <= int(k) < len(choices)
                    }
            elif "noul" in ans:
                p_true = max(0.0, min(1.0, finite_float(ans.get("noul"), 0.5)))
                answers[fname] = "true" if p_true >= 0.5 else "false"
                probs_map[fname] = {"true": round(p_true, 6), "false": round(1.0 - p_true, 6)}

            extra_field = laya_block.get(fname) or {}
            if isinstance(extra_field.get("prediction_set"), list):
                laya_psets[fname] = [str(x) for x in extra_field["prediction_set"]]
            if extra_field.get("route") in ("auto", "review"):
                laya_routes[fname] = str(extra_field["route"])
            if extra_field.get("route_reason"):
                laya_reasons[fname] = str(extra_field["route_reason"])

        conf_m, jev_m, ent_m, pset_m, route_m, reason_m, overall_r = _finalize_uncertainty_metrics(
            probs_map, answers, schema, laya_routes, laya_psets, laya_reasons
        )
        return JevResult(
            answers=answers,
            probabilities=probs_map,
            confidence=conf_m,
            latency_ms=round(elapsed_ms, 2),
            backend=backend_label,
            usage=raw_body.get("usage") or {
                "prompt_eval_count": raw_body.get("prompt_eval_count", 0),
                "eval_count": raw_body.get("eval_count", 0),
            },
            raw=raw_body,
            jev_confidence=jev_m,
            entropy_confidence=ent_m,
            prediction_sets=pset_m,
            routes=route_m,
            route_reasons=reason_m,
            overall_route=overall_r,
        )

    def _decide_ollaya(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
        temperature: float = 1.0,
    ) -> List[JevResult]:
        base_url = self._normalize_url(self.server_url or self.DEFAULT_PROVIDER_URLS["ollaya"])
        if ":11435" not in base_url and self.provider != "ollaya":
            base_url = self.DEFAULT_PROVIDER_URLS["ollaya"]

        model_id = self._resolve_model_id(base_url, provider_hint="ollaya")
        if model_id in ("default", "auto", "local-model", ""):
            model_id = "laya"

        questions = self._build_laya_questions(schema, instructions)
        results: List[JevResult] = []
        endpoint = f"{base_url}/api/decide"

        for ctx in contexts:
            payload: Dict[str, Any] = {
                "model": model_id,
                "state": ctx,
                "questions": questions,
                "extras": ["laya", "logits"],
            }
            if temperature and temperature != 1.0:
                payload["options"] = {"temperature": float(temperature)}

            t0 = time.perf_counter()
            raw_body = self._post_json(endpoint, payload, self.timeout)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            results.append(
                self._parse_typesafe_systemone_response(
                    raw_body, schema, f"ollaya:{raw_body.get('model', model_id)}", elapsed_ms
                )
            )
        return results

    def _decide_jevos(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
    ) -> List[JevResult]:
        """Execute requests against a local feder-cr/jevos OpenVINO CPU server (:8017 /v1/systemone)."""
        base_url = self._normalize_url(self.server_url or self.DEFAULT_PROVIDER_URLS["jevos"])
        if ":8017" not in base_url and self.provider != "jevos":
            base_url = self.DEFAULT_PROVIDER_URLS["jevos"]

        model_id = self.model_id if self.model_id not in ("default", "auto", "local-model", "") else "jev-latest"
        questions = self._build_laya_questions(schema, instructions)
        results: List[JevResult] = []
        endpoint = f"{base_url}/v1/systemone"

        for ctx in contexts:
            payload = {
                "model": model_id,
                "state": ctx,
                "questions": questions,
            }
            t0 = time.perf_counter()
            raw_body = self._post_json(endpoint, payload, self.timeout)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            results.append(
                self._parse_typesafe_systemone_response(
                    raw_body, schema, f"jevos:{raw_body.get('model', model_id)}", elapsed_ms
                )
            )
        return results

    # -------------------------------------------------------------------------
    # Backend 4: Fast Single-Token Logit Readout + JSON Chat Fallback
    # (LM Studio :1234 / Ollama :11434)
    # -------------------------------------------------------------------------
    def _decide_fast_chat(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
        base_url: Optional[str] = None,
    ) -> List[JevResult]:
        clean_base = (base_url or self.server_url).rstrip("/")
        if clean_base.endswith("/v1"):
            clean_base = clean_base[:-3]
        try:
            return self._decide_single_token_logits(contexts, schema, instructions, base_url=clean_base)
        except _LogprobsUnsupported as e:
            _log.info(f"Jev single-token logits unsupported on {clean_base} ({e}); falling back to compact JSON.")
            original_url = self.server_url
            try:
                self.server_url = clean_base
                return self._decide_chat_fallback(contexts, schema, instructions)
            finally:
                self.server_url = original_url

    @staticmethod
    def _open_url(url_or_req: Union[str, urllib.request.Request], timeout: float):
        """Open HTTP URLs, bypassing system HTTP_PROXY for local loopback servers."""
        raw_url = url_or_req.full_url if isinstance(url_or_req, urllib.request.Request) else str(url_or_req)
        host = (urllib.parse.urlparse(raw_url).hostname or "").lower()
        if host in ("127.0.0.1", "localhost", "::1"):
            return _NO_PROXY_OPENER.open(url_or_req, timeout=timeout)
        return urllib.request.urlopen(url_or_req, timeout=timeout)

    @staticmethod
    def _post_json(url: str, payload: dict, timeout: float) -> dict:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with JevClient._open_url(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))

    @staticmethod
    def _extract_label_logprobs(top_entries: List[Dict[str, Any]], labels: List[str]) -> Tuple[Dict[str, float], int]:
        """
        Aggregate logprobs per candidate label (merging bare `"A"` and spaced `" A"`
        via log-sum-exp, matching ollaya `llm_logits.rs`).
        Returns `(raw_logprobs_by_label, matched_label_count)`.
        """
        buckets: Dict[str, List[float]] = {lbl: [] for lbl in labels}
        for entry in top_entries:
            tok_raw = str(entry.get("token", ""))
            tok_norm = tok_raw.strip().strip("().:\"'").upper()
            if not tok_norm or tok_norm not in buckets:
                continue
            lp = finite_float(entry.get("logprob"), -30.0)
            buckets[tok_norm].append(lp)

        matched = sum(1 for v in buckets.values() if v)
        seen_vals = [max(v) for v in buckets.values() if v]
        floor_lp = (min(seen_vals) - 6.0) if seen_vals else -18.0
        floor_lp = max(-22.0, min(-8.0, floor_lp))

        out: Dict[str, float] = {}
        for lbl, lps in buckets.items():
            if not lps:
                out[lbl] = floor_lp
            elif len(lps) == 1:
                out[lbl] = lps[0]
            else:
                mx = max(lps)
                out[lbl] = mx + math.log(sum(math.exp(v - mx) for v in lps))
        return out, matched

    def _decide_single_token_logits(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
        base_url: Optional[str] = None,
    ) -> List[JevResult]:
        """
        Execute single-token logit readout (`llm-logits-v1` + `cygnet` option letters)
        in two causal stages (`stage=1` diagnosis -> `stage=2` dependent action/risk)
        sharing the System+State KV prefix for sub-second execution and true calibrated
        probability distributions across ALL candidate options.
        """
        clean_base = (base_url or self.server_url).rstrip("/")
        if clean_base.endswith("/v1"):
            clean_base = clean_base[:-3]

        provider_tag = (
            "ollama" if ":11434" in clean_base else ("lmstudio" if ":1234" in clean_base else (self.provider or "chat"))
        )
        model_id = self._resolve_model_id(clean_base, provider_hint=provider_tag)
        endpoint = f"{clean_base}/v1/chat/completions"

        # If any field exceeds 26 options, fall back cleanly to JSON mode
        if any(len(f.choices) > len(_LETTERS) for f in schema.fields.values()):
            raise _LogprobsUnsupported("field has >26 options")

        cal_mem = get_calibration_memory()
        sys_msg = (
            "You are a deterministic SCADA decision engine (Jev/Ollaya mode). "
            "Read the State and Question, evaluate all Options, and reply with ONLY "
            "the single label of the best option (A, B, C, ... or 0..9). No explanation."
        )
        if instructions:
            sys_msg += f"\nDomain Rules: {instructions}"

        ordered_fields = sorted(schema.fields.items(), key=lambda kv: (kv[1].stage, 0))
        results: List[JevResult] = []

        for ctx in contexts:
            t0 = time.perf_counter()
            precedents = cal_mem.relevant_exemplars(ctx, schema.field_names(), limit=2)
            # Wrap telemetry inside stable <evidence> framing (feder-cr/jev prompt.hpp) for KV prefix reuse
            state_block = f"<evidence>\n{ctx}\n</evidence>"
            if precedents:
                state_block += "\nVerified Plant Precedents:\n- " + "\n- ".join(precedents)

            answers: Dict[str, Any] = {}
            probs_map: Dict[str, Dict[str, float]] = {}
            temps_map: Dict[str, float] = {}
            stage1_summary_parts: List[str] = []
            total_prompt_toks = 0
            total_comp_toks = 0

            for fname, fdef in ordered_fields:
                is_score = fdef.field_type == "score" and len(fdef.choices) <= 10
                is_bool = fdef.field_type in ("boolean", "noul") or fdef.choices == ["true", "false"]
                # Use unambiguous A..Z option letters for all open-weight instruct logit readouts
                # (matches jevk5/cygnet and avoids 0-vs-K ordinal inversion when index 0 = CRITICAL)
                labels = [_LETTERS[0], _LETTERS[1]] if is_bool else list(_LETTERS[: len(fdef.choices)])

                opt_lines: List[str] = []
                for lbl, choice_key in zip(labels, fdef.choices):
                    desc = fdef.option_description(choice_key)
                    if desc:
                        opt_lines.append(f"{lbl}. {choice_key}: {desc}")
                    else:
                        opt_lines.append(f"{lbl}. {choice_key}")

                # Monotonic ordinal scale rubric (feder-cr/jev score_instructions pattern)
                scale_hint = ""
                if is_score and len(fdef.choices) >= 2:
                    scale_hint = f"\nOrdered Scale: {' < '.join(fdef.choices)}"

                stage_note = ""
                if fdef.stage >= 2 and stage1_summary_parts:
                    stage_note = "\nStage-1 Assessment: " + "; ".join(stage1_summary_parts) + "\n"

                user_msg = (
                    f"{state_block}\n{stage_note}\n"
                    f"Question ({fname}): {fdef.description}{scale_hint}\n"
                    f"Options:\n" + "\n".join(opt_lines) + "\n"
                    f"Answer with only the option label ({labels[0]}..{labels[-1]}):"
                )

                payload: Dict[str, Any] = {
                    "model": model_id,
                    "messages": [
                        {"role": "system", "content": sys_msg},
                        {"role": "user", "content": user_msg},
                    ],
                    "max_tokens": 1,
                    "temperature": 0.0,
                    "logprobs": True,
                    "top_logprobs": 20,
                }
                if provider_tag == "ollama":
                    payload["think"] = False
                else:
                    payload["chat_template_kwargs"] = {"enable_thinking": False}

                try:
                    body = self._post_json(endpoint, payload, self.timeout)
                except urllib.error.HTTPError as http_err:
                    if http_err.code in (400, 404, 422):
                        payload_plain = {
                            k: v for k, v in payload.items()
                            if k not in ("chat_template_kwargs", "think")
                        }
                        try:
                            body = self._post_json(endpoint, payload_plain, self.timeout)
                        except urllib.error.HTTPError as err2:
                            raise _LogprobsUnsupported(f"HTTP {err2.code}") from err2
                    else:
                        raise

                choice0 = (body.get("choices") or [{}])[0]
                lp_content = ((choice0.get("logprobs") or {}).get("content")) or []
                raw_lps, matched_count = self._extract_label_logprobs(
                    (lp_content[0].get("top_logprobs") or []) if lp_content else [], labels
                )

                # If model spent token 0 inside <think>/reasoning, switch once to non-thinking candidate
                if matched_count == 0 and (choice0.get("message") or {}).get("reasoning"):
                    candidates = self._list_server_models(clean_base)
                    alt = self._pick_closest_jev_model(
                        [m for m in candidates if m != model_id], provider_hint=provider_tag
                    )
                    if alt:
                        model_id = alt
                        payload["model"] = alt
                        body = self._post_json(endpoint, payload, self.timeout)
                        choice0 = (body.get("choices") or [{}])[0]
                        lp_content = ((choice0.get("logprobs") or {}).get("content")) or []
                        raw_lps, matched_count = self._extract_label_logprobs(
                            (lp_content[0].get("top_logprobs") or []) if lp_content else [], labels
                        )

                usage = body.get("usage") or {}
                total_prompt_toks += int(usage.get("prompt_tokens", 0) or 0)
                total_comp_toks += int(usage.get("completion_tokens", 0) or 0)

                if not lp_content or not (lp_content[0].get("top_logprobs")):
                    raise _LogprobsUnsupported("server returned no top_logprobs")

                if matched_count == 0:
                    raise _LogprobsUnsupported(
                        f"emitted non-label token {lp_content[0].get('token')!r} instead of {labels[0]}..{labels[-1]}"
                    )

                label_to_choice = dict(zip(labels, fdef.choices))
                raw_choice_scores = {label_to_choice[lbl]: lp for lbl, lp in raw_lps.items()}

                qtype = "score" if is_score else ("noul" if is_bool else "choice")
                mult = cal_mem.get_multiplier(model_id, fname)
                temp = adaptive_temperature(
                    qtype=qtype,
                    num_options=len(fdef.choices),
                    raw_logits=list(raw_choice_scores.values()),
                    state_tokens=int(usage.get("prompt_tokens", 0) or 0),
                    model_name=model_id,
                    learned_multiplier=mult,
                )
                probs = softmax_logits(raw_choice_scores, temperature=temp)
                chosen = max(probs, key=lambda k: probs[k])

                answers[fname] = chosen
                probs_map[fname] = probs
                temps_map[fname] = temp

                if fdef.stage == 1:
                    stage1_summary_parts.append(f"{fname}={chosen} ({probs[chosen] * 100:.0f}%)")

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            conf_m, jev_m, ent_m, pset_m, route_m, reason_m, overall_r = _finalize_uncertainty_metrics(
                probs_map, answers, schema
            )
            results.append(
                JevResult(
                    answers=answers,
                    probabilities=probs_map,
                    confidence=conf_m,
                    latency_ms=round(elapsed_ms, 2),
                    backend=f"{provider_tag}-logits:{model_id}",
                    usage={"prompt_tokens": total_prompt_toks, "completion_tokens": total_comp_toks},
                    jev_confidence=jev_m,
                    entropy_confidence=ent_m,
                    prediction_sets=pset_m,
                    routes=route_m,
                    route_reasons=reason_m,
                    overall_route=overall_r,
                    temperatures=temps_map,
                )
            )
        return results

    def _decide_chat_fallback(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
    ) -> List[JevResult]:
        base_url = self.server_url.rstrip("/")
        if base_url.endswith("/v1"):
            base_url = base_url[:-3]
        endpoint = f"{base_url}/v1/chat/completions"
        results = []
        provider_hint = "ollama" if ":11434" in base_url else ("lmstudio" if ":1234" in base_url else self.provider)
        model_id = self._resolve_model_id(base_url, provider_hint=provider_hint)

        answers_props = {
            name: {
                "type": "string",
                "description": f.description,
                "enum": f.choices,
            }
            for name, f in schema.fields.items()
        }
        conf_props = {
            name: {"type": "integer", "minimum": 35, "maximum": 99}
            for name in schema.fields.keys()
        }

        json_schema = {
            "type": "object",
            "properties": {
                "answers": {
                    "type": "object",
                    "properties": answers_props,
                    "required": list(schema.fields.keys()),
                },
                "confidence": {
                    "type": "object",
                    "properties": conf_props,
                    "required": list(schema.fields.keys()),
                },
            },
            "required": ["answers", "confidence"],
        }

        sys_msg = (
            "You are a deterministic SCADA decision engine (Jev mode). "
            "Respond with compact single-line JSON containing:\n"
            '  "answers": exact enum choice for every field,\n'
            '  "confidence": integer 35-99 certainty percentage for each field.\n'
            "No prose, no indentation, no markdown fences.\n"
        )
        if instructions:
            sys_msg += f"\nInstructions:\n{instructions}"

        def _post_completion(payload_dict: dict) -> dict:
            return self._post_json(endpoint, payload_dict, self.timeout)

        for ctx in contexts:
            t0 = time.perf_counter()
            base_payload: Dict[str, Any] = {
                "model": model_id,
                "messages": [
                    {"role": "system", "content": sys_msg},
                    {"role": "user", "content": ctx},
                ],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {"name": "decision", "strict": True, "schema": json_schema},
                },
                "temperature": 0.0,
                "max_tokens": 320,
                "logprobs": True,
                "top_logprobs": 20,
            }

            body: dict
            try:
                body = _post_completion(base_payload)
            except urllib.error.HTTPError as http_err:
                if http_err.code in (400, 404, 422):
                    retry_payload = {k: v for k, v in base_payload.items() if k not in ("logprobs", "top_logprobs")}
                    try:
                        body = _post_completion(retry_payload)
                    except urllib.error.HTTPError:
                        retry_payload["response_format"] = {"type": "json_object"}
                        body = _post_completion(retry_payload)
                else:
                    raise

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            choice0 = body.get("choices", [{}])[0]
            msg_obj = choice0.get("message", {}) or {}
            content = msg_obj.get("content", "") or ""
            if not content.strip() and (msg_obj.get("reasoning") or msg_obj.get("thinking")):
                candidates = self._list_server_models(base_url)
                alt_model = next(
                    (m for m in candidates if m != model_id and any(k in m.lower() for k in ("lfm2", "phi4-mini", "qwen2.5", "mistral", "decision", "jev"))),
                    None,
                )
                retry_model = alt_model or model_id
                larger_payload = {**base_payload, "model": retry_model, "max_tokens": 1536}
                larger_payload.pop("logprobs", None)
                larger_payload.pop("top_logprobs", None)
                t0_retry = time.perf_counter()
                body = _post_completion(larger_payload)
                elapsed_ms = (time.perf_counter() - t0_retry) * 1000.0
                model_id = retry_model
                choice0 = body.get("choices", [{}])[0]
                msg_obj = choice0.get("message", {}) or {}
                content = msg_obj.get("content", "") or ""

            clean_content = re.sub(r"<think>[\s\S]*?</think>", "", content, flags=re.IGNORECASE).strip()
            if clean_content.startswith("```"):
                clean_content = re.sub(r"^```(?:json)?\s*", "", clean_content)
                clean_content = re.sub(r"\s*```$", "", clean_content)
            if not clean_content.startswith("{"):
                m_json = re.search(r"\{[\s\S]*\}", clean_content)
                if m_json:
                    clean_content = m_json.group(0)
            try:
                parsed_json = json.loads(clean_content)
            except Exception as parse_err:
                raise ValueError(f"Decision model returned non-JSON output: {clean_content[:200]!r}") from parse_err
            if not isinstance(parsed_json, dict):
                raise ValueError("Decision model returned JSON that is not an object")

            raw_answers = parsed_json.get("answers") if isinstance(parsed_json.get("answers"), dict) else parsed_json
            raw_conf = parsed_json.get("confidence") if isinstance(parsed_json.get("confidence"), dict) else {}
            raw_runner = parsed_json.get("runner_up") if isinstance(parsed_json.get("runner_up"), dict) else {}

            answers: Dict[str, Any] = {}
            for k, v in raw_answers.items():
                if k in schema.fields:
                    choices = schema.fields[k].choices
                    val_str = str(v)
                    if not choices or val_str in choices:
                        answers[k] = val_str
                    else:
                        norm_v = val_str.strip().upper().replace(" ", "_")
                        matched = next((c for c in choices if c.upper() == norm_v), None)
                        if matched:
                            answers[k] = matched

            if not answers:
                raise ValueError("Decision model returned no valid choices for the schema")

            logprob_tokens = (choice0.get("logprobs") or {}).get("content") or []
            probs_map: Dict[str, Dict[str, float]] = {}

            for fname, chosen_val in answers.items():
                choices = schema.fields[fname].choices or [chosen_val]
                field_probs: Dict[str, float] = {}

                if logprob_tokens and len(choices) > 1:
                    chosen_upper = str(chosen_val).upper()
                    for idx_tok, tok_info in enumerate(logprob_tokens):
                        tok_str = str(tok_info.get("token", "")).strip('"\' \t\r\n').upper()
                        prev_tok = str(logprob_tokens[idx_tok - 1].get("token", "")) if idx_tok > 0 else ""
                        if (
                            tok_str
                            and len(tok_str) >= 3
                            and ('"' in prev_tok or ':' in prev_tok or tok_info.get("token", "").startswith('"'))
                            and chosen_upper.startswith(tok_str)
                        ):
                            top_lps = tok_info.get("top_logprobs") or []
                            cand_weights: Dict[str, float] = {}
                            for c in choices:
                                c_up = c.upper()
                                best_lp = None
                                for entry in top_lps:
                                    e_tok = str(entry.get("token", "")).strip('"\' \t\r\n').upper()
                                    if e_tok and len(e_tok) >= 2 and c_up.startswith(e_tok):
                                        lp = finite_float(entry.get("logprob"), -20.0)
                                        if best_lp is None or lp > best_lp:
                                            best_lp = lp
                                if best_lp is not None and best_lp > -10.0:
                                    cand_weights[c] = math.exp(best_lp)
                            if chosen_val in cand_weights and len(cand_weights) >= 2 and sum(cand_weights.values()) >= 0.25:
                                total_w = sum(cand_weights.values()) or 1.0
                                field_probs = {c: cand_weights.get(c, 0.0) / total_w for c in choices}
                                break

                if not field_probs:
                    raw_c = raw_conf.get(fname)
                    c_pct = finite_float(raw_c, 82.0) if raw_c is not None else 82.0
                    if c_pct <= 1.0:
                        c_pct *= 100.0
                    c_pct = max(25.0, min(99.0, c_pct))
                    p_chosen = c_pct / 100.0

                    other_choices = [c for c in choices if c != chosen_val]
                    if not other_choices:
                        field_probs = {chosen_val: 1.0}
                    else:
                        rem = max(0.0, 1.0 - p_chosen)
                        runner_entry = raw_runner.get(fname) if isinstance(raw_runner.get(fname), dict) else {}
                        runner_choice = str(runner_entry.get("choice", ""))
                        runner_pct = finite_float(runner_entry.get("pct"), 0.0)
                        if runner_pct > 1.0:
                            runner_pct /= 100.0

                        field_probs = {chosen_val: p_chosen}
                        if runner_choice in other_choices and runner_pct > 0:
                            r_share = min(rem * 0.85, runner_pct)
                            field_probs[runner_choice] = r_share
                            tail_choices = [c for c in other_choices if c != runner_choice]
                            tail_share = (rem - r_share) / len(tail_choices) if tail_choices else 0.0
                            for tc in tail_choices:
                                field_probs[tc] = tail_share
                        else:
                            each = rem / len(other_choices)
                            for oc in other_choices:
                                field_probs[oc] = each

                    total_fp = sum(field_probs.values()) or 1.0
                    field_probs = {k: round(v / total_fp, 4) for k, v in field_probs.items()}

                probs_map[fname] = field_probs

            provider_tag = self.provider if self.provider != "auto" else (
                "ollama" if ":11434" in base_url else ("lmstudio" if ":1234" in base_url else "chat")
            )
            conf_m, jev_m, ent_m, pset_m, route_m, reason_m, overall_r = _finalize_uncertainty_metrics(
                probs_map, answers, schema
            )

            results.append(
                JevResult(
                    answers=answers,
                    probabilities=probs_map,
                    confidence=conf_m,
                    latency_ms=elapsed_ms,
                    backend=f"{provider_tag}:{model_id}",
                    usage=body.get("usage", {}),
                    raw=body,
                    jev_confidence=jev_m,
                    entropy_confidence=ent_m,
                    prediction_sets=pset_m,
                    routes=route_m,
                    route_reasons=reason_m,
                    overall_route=overall_r,
                )
            )
        return results

    def _list_server_models(self, base_url: str) -> List[str]:
        """List non-embedding, non-mmproj model IDs from OpenAI /v1/models or Ollama /api/tags."""
        clean_url = self._normalize_url(base_url)
        ids: List[str] = []
        try:
            with JevClient._open_url(f"{clean_url}/v1/models", timeout=2) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                ids = [
                    m.get("id") for m in data.get("data", [])
                    if m.get("id")
                    and "embed" not in m.get("id", "").lower()
                    and "mmproj" not in m.get("id", "").lower()
                ]
        except Exception:
            pass
        if not ids:
            try:
                with JevClient._open_url(f"{clean_url}/api/tags", timeout=2) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    ids = [
                        m.get("name") for m in data.get("models", [])
                        if m.get("name")
                        and "embed" not in m.get("name", "").lower()
                        and "mmproj" not in m.get("name", "").lower()
                    ]
            except Exception:
                pass
        return ids

    @staticmethod
    def _pick_closest_jev_model(model_ids: List[str], provider_hint: str = "chat") -> Optional[str]:
        """
        Rank available models for the target runtime:
          - Ollaya (:11435): prefers native decision checkpoints (`laya`, `jev-style`, `jevk5`, `winnow`, `decider`).
          - LM Studio / Ollama OpenAI logit API: prefers fast non-thinking instruct
            checkpoints (`phi4-mini`, `qwen2.5`, `lfm2.5-1.2b`, `mistral`) over reasoning/cloud builds.
        """
        if not model_ids:
            return None

        is_ollaya = provider_hint == "ollaya"

        def _score(mid: str) -> int:
            low = mid.lower()
            s = 0
            if is_ollaya:
                if any(k in low for k in ("winnow", "jevk5", "decider", "laya", "jev-style", "cygnet")):
                    s += 1200
            else:
                if any(k in low for k in ("phi4-mini", "qwen2.5", "lfm2.5-1.2b")):
                    s += 950
                elif "lfm2" in low and "2.6b" not in low:
                    s += 900
                if any(k in low for k in ("jevk5", "winnow", "decider")):
                    s += 800
                elif "jev-style" in low or "decision" in low:
                    s += 600
                elif any(k in low for k in ("mistral", "qwen", "phi")):
                    s += 320
                elif "gemma4:e4b" in low or "gemma-4-e4b" in low:
                    s += 240
            if any(k in low for k in ("1b", "1.2b", "2b", "3b", "4b", "mini", "e4b")):
                s += 50
            if any(k in low for k in ("2.6b", "thinking", "heretic", "uncensored", "cloud", "27b", "30b", "70b", "120b", "trellis")):
                s -= 300
            return s

        return max(model_ids, key=_score)

    def _resolve_model_id(self, base_url: Optional[str] = None, provider_hint: str = "chat") -> str:
        """Use the configured model id, or pick the best decision model for the runtime."""
        ids = self._list_server_models(base_url or self.server_url)
        if self.model_id and self.model_id not in ("default", "auto", "local-model"):
            if not ids or self.model_id in ids:
                return self.model_id
        best = self._pick_closest_jev_model(ids, provider_hint=provider_hint)
        if best:
            return best
        return self.model_id

    # -------------------------------------------------------------------------
    # Backend 4: Laya System-1 Non-Autoregressive Decision Engine
    # Install:  pip install laya              (English + multilingual, PyTorch)
    #           pip install laya[onnx]        (CPU-only ONNX, no GPU needed)
    #           pip install laya[serve]       (HTTP /predict server)
    #           pip install laya[mcp]         (MCP tool-calling server)
    # Models auto-cached after first download (~1.7 GB)
    # -------------------------------------------------------------------------

    @staticmethod
    def _has_cached_laya_weights() -> bool:
        """Check whether Laya model weights actually exist in local HF cache."""
        import os
        hf_home = os.environ.get("HF_HOME") or os.path.join(os.path.expanduser("~"), ".cache", "huggingface")
        snap_dir = os.path.join(hf_home, "hub", "models--convaiinnovations--laya", "snapshots")
        if not os.path.isdir(snap_dir):
            return False
        for _root, _dirs, files in os.walk(snap_dir):
            for fn in files:
                if fn.endswith((".onnx", ".safetensors", ".bin", ".pt")):
                    return True
        return False

    def _init_laya_router(self) -> None:
        """
        Lazy-init the Laya Router only when weights exist locally (unless provider=='laya').
        """
        if self._laya_router is not None and getattr(self, "_laya_usable", True):
            return
        self._laya_init_attempted = True
        if self.provider != "laya" and not self._has_cached_laya_weights():
            self._laya_router = None
            self._laya_usable = False
            return
        try:
            import sys
            # Suppress broken optional vision/audio extensions on Windows Python 3.14
            # (torchvision and torchaudio C++ DLLs have version mismatches; Laya is text-only)
            if "torchvision" not in sys.modules:
                sys.modules["torchvision"] = None
            if "torchaudio" not in sys.modules:
                sys.modules["torchaudio"] = None

            from laya import Router  # type: ignore
            self._laya_router = Router(device=self.laya_device)
            self._laya_usable = True
            if self.laya_preload:
                try:
                    self._laya_router.predict(
                        "warmup",
                        {"_warmup": {"type": "choice", "instructions": "warmup", "criteria": {"a": "a", "b": "b"}}},
                    )
                except Exception as warm_err:
                    self._laya_usable = False
                    _log.warning(f"Jev: Laya warmup failed ({warm_err!r}); disabling broken Laya fallback.")
        except ImportError as e:
            self._laya_router = None
            self._laya_usable = False
            _log.warning(f"Jev: Laya not importable in this interpreter ({sys.executable}): {e!r}.")
        except Exception as e:
            self._laya_router = None
            self._laya_usable = False
            _log.warning(f"Jev: Laya Router init failed: {e!r}")

    def _laya_available(self) -> bool:
        """Return True if the laya package and cached checkpoint are actually usable."""
        if self._laya_router is not None:
            return bool(getattr(self, "_laya_usable", True))
        if not getattr(self, "_laya_init_attempted", False):
            self._laya_init_attempted = True
            self._init_laya_router()
        return self._laya_router is not None and bool(getattr(self, "_laya_usable", True))

    def _build_laya_questions(self, schema: DecisionSchema, instructions: str) -> dict:
        """
        Translate a DecisionSchema into Laya / Ollaya typed-question format with
        rich criteria descriptions so zero-shot classification separates nuanced faults.

        Mapping rules:
          field_type="boolean" / "noul" or ["true","false"] -> "noul"   (calibrated P(true))
          field_type="score" or score keyword + <=10 choices -> "score"  (expected level)
          everything else                                    -> "choice" ({label: description})
        """
        SCORE_KEYWORDS = {
            "severity", "urgency", "priority", "risk", "level",
            "criticality", "intensity", "confidence", "score", "grade",
        }
        questions: Dict[str, Any] = {}
        for fname, fdef in schema.fields.items():
            base_instr = fdef.description or fname
            if instructions:
                base_instr = f"{instructions} | {base_instr}"

            if fdef.field_type in ("boolean", "noul") or fdef.choices == ["true", "false"]:
                noul_q: Dict[str, Any] = {"type": "noul", "instructions": base_instr}
                if fdef.criteria:
                    noul_q["criteria"] = {k: v for k, v in fdef.criteria.items() if k in ("true", "false")}
                questions[fname] = noul_q
            elif (
                fdef.field_type == "score"
                or (any(kw in fname.lower() for kw in SCORE_KEYWORDS) and 2 <= len(fdef.choices) <= 10)
            ):
                score_criteria = [
                    (f"{c}: {fdef.option_description(c)}" if fdef.option_description(c) else c)
                    for c in fdef.choices
                ]
                questions[fname] = {
                    "type": "score",
                    "instructions": base_instr,
                    "criteria": score_criteria,
                }
            else:
                questions[fname] = {
                    "type": "choice",
                    "instructions": base_instr,
                    "criteria": {
                        c: (fdef.option_description(c) or c) for c in fdef.choices
                    },
                }
        return questions

    def _laya_result_to_jev(
        self,
        laya_raw: dict,
        schema: DecisionSchema,
        elapsed_ms: float,
    ) -> JevResult:
        """
        Map a single Laya result dict (classic Router or VegaAgent) to JevResult
        with calibrated probability distributions, conformal sets, and route gating.
        """
        answers: Dict[str, Any] = {}
        probs_map: Dict[str, Dict[str, float]] = {}
        laya_routes: Dict[str, str] = {}
        laya_psets: Dict[str, List[str]] = {}
        laya_reasons: Dict[str, str] = {}

        laya_answers = laya_raw.get("answers", {})

        for fname, fdef in schema.fields.items():
            ans_block = laya_answers.get(fname, {})
            if not ans_block:
                continue

            if "choice" in ans_block:
                chosen = ans_block.get("choice", "")
                answers[fname] = chosen
                raw_probs: Dict[str, float] = ans_block.get("probabilities", {})
                if raw_probs:
                    total = sum(raw_probs.values()) or 1.0
                    probs_map[fname] = {k: v / total for k, v in raw_probs.items()}
                else:
                    probs_map[fname] = {chosen: 1.0}

            elif "score" in ans_block:
                score_val = float(ans_block.get("score", 0.0))
                distribution: Dict[str, float] = ans_block.get("distribution", {})
                choices = fdef.choices or []
                idx = max(0, min(int(round(score_val)), max(len(choices) - 1, 0)))
                chosen = choices[idx] if choices else str(score_val)
                answers[fname] = chosen
                if distribution and choices:
                    probs_map[fname] = {
                        choices[int(k)]: float(v)
                        for k, v in distribution.items()
                        if str(k).isdigit() and 0 <= int(k) < len(choices)
                    }
                else:
                    probs_map[fname] = {chosen: 1.0}

            elif "noul" in ans_block:
                p_true = float(ans_block.get("noul", 0.5))
                chosen = "true" if p_true >= 0.5 else "false"
                answers[fname] = chosen
                probs_map[fname] = {"true": p_true, "false": round(1.0 - p_true, 6)}

            if isinstance(ans_block.get("prediction_set"), list):
                laya_psets[fname] = [str(x) for x in ans_block["prediction_set"]]
            if ans_block.get("route") in ("auto", "review"):
                laya_routes[fname] = str(ans_block["route"])
            if ans_block.get("route_reason"):
                laya_reasons[fname] = str(ans_block["route_reason"])

        routing = laya_raw.get("routing", {})
        backend_label = f"laya-{routing.get('model', self.laya_model)}"
        conf_m, jev_m, ent_m, pset_m, route_m, reason_m, overall_r = _finalize_uncertainty_metrics(
            probs_map, answers, schema, laya_routes, laya_psets, laya_reasons
        )

        return JevResult(
            answers=answers,
            probabilities=probs_map,
            confidence=conf_m,
            latency_ms=elapsed_ms,
            backend=backend_label,
            usage={"input_tokens": laya_raw.get("usage", {}).get("input_tokens", 0)},
            raw=laya_raw,
            jev_confidence=jev_m,
            entropy_confidence=ent_m,
            prediction_sets=pset_m,
            routes=route_m,
            route_reasons=reason_m,
            overall_route=overall_r,
        )

    def _decide_laya(
        self,
        contexts: List[str],
        schema: DecisionSchema,
        instructions: str,
    ) -> List[JevResult]:
        """
        Route all contexts through the Laya non-autoregressive engine.

        Single context   -> Router.predict()       (~33ms, one forward pass)
        Multiple contexts -> Router.predict_batch() (shared forward passes, ~7ms/question batched)

        Output is mapped to JevResult with full probability distributions so
        horizontal bars work identically to all other backends in both apps.
        """
        self._init_laya_router()
        if self._laya_router is None:
            raise RuntimeError(
                "Laya is not installed. Run one of:\n"
                "  pip install laya          # PyTorch (GPU or CPU)\n"
                "  pip install laya[onnx]    # CPU-only ONNX, no GPU required\n"
            )

        questions = self._build_laya_questions(schema, instructions)
        results: List[JevResult] = []
        t0 = time.perf_counter()

        if len(contexts) == 1:
            model_override: Dict[str, Any] = {}
            if self.laya_model not in ("auto", "", None):
                model_override["model"] = self.laya_model
            laya_raw = self._laya_router.predict(contexts[0], questions, **model_override)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            results.append(self._laya_result_to_jev(laya_raw, schema, elapsed_ms))
        else:
            batch_requests = [{"state": ctx, "questions": questions} for ctx in contexts]
            laya_batch = self._laya_router.predict_batch(batch_requests)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            per_ms = elapsed_ms / max(len(laya_batch), 1)
            for laya_raw in laya_batch:
                results.append(self._laya_result_to_jev(laya_raw, schema, per_ms))

        return results
