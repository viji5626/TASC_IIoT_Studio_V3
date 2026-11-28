"""
Schema definitions for jev_decision.
Mirrors Qwen-2.5-1B-RLCD/core/schema.py but with a simpler API surface.
"""
from dataclasses import dataclass, field
from typing import Dict, List, Optional


@dataclass
class DecisionField:
    """A single field in a decision schema."""
    description: str
    choices: List[str]
    field_type: str = "enum"  # "enum" | "choice" | "score" | "boolean" | "noul"
    criteria: Optional[Dict[str, str]] = None  # optional label -> criteria description
    stage: int = 1  # 1 = primary classification, 2 = conditioned on Stage-1 findings

    def __post_init__(self):
        if self.field_type in ("boolean", "noul"):
            self.choices = ["true", "false"]
        elif not self.choices:
            raise ValueError("Enum/score fields must have choices defined.")
        elif len(self.choices) > 255:
            raise ValueError(f"Maximum 255 choices allowed (got {len(self.choices)}).")

    def option_description(self, choice: str) -> str:
        """Return rich criteria text for prompting/Laya if configured, else empty."""
        if not self.criteria:
            return ""
        return str(self.criteria.get(choice, "") or "").strip()

    def to_dict(self):
        d = {
            "type": self.field_type,
            "description": self.description,
            "choices": self.choices,
            "stage": self.stage,
        }
        if self.criteria:
            d["criteria"] = self.criteria
        return d


class DecisionSchema:
    """
    A collection of decision fields to fill in parallel.

    Example:
        schema = DecisionSchema({
            "severity": DecisionField(
                description="What is the severity?",
                choices=["critical", "high", "medium", "low"]
            ),
            "escalate": DecisionField(
                description="Should this be escalated immediately?",
                field_type="boolean",
                choices=[]
            )
        })
    """

    def __init__(self, fields: dict):
        self.fields = {}
        for name, spec in fields.items():
            if isinstance(spec, DecisionField):
                self.fields[name] = spec
            elif isinstance(spec, dict):
                ftype = spec.get("type", "enum")
                desc = spec.get("description", "")
                choices = spec.get("choices", [])
                criteria = spec.get("criteria")
                stage = int(spec.get("stage", 1))
                self.fields[name] = DecisionField(
                    description=desc,
                    choices=choices,
                    field_type=ftype,
                    criteria=criteria,
                    stage=stage,
                )
            else:
                raise TypeError(f"Field '{name}' must be a DecisionField or dict.")

    def to_raw_dict(self) -> dict:
        """Convert to the raw dict format used by the Qwen engine."""
        return {name: f.to_dict() for name, f in self.fields.items()}

    def field_names(self) -> List[str]:
        return list(self.fields.keys())

    def __len__(self):
        return len(self.fields)
