"""Offline, local peer profiling and outcome-model training.

Input is read from a pipe. Message text is never included in output or errors.
"""
import json
import math
import os
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss

TOPICS = json.loads(Path(__file__).with_name("topics.json").read_text())
INTENTS = ("asking to learn the subject", "explaining or offering help on the subject", "other discussion")
FEATURE_COUNT = 5


class Classifier:
    def __init__(self):
        import torch
        from sentence_transformers import SentenceTransformer
        from transformers import AutoModelForSequenceClassification, AutoTokenizer, pipeline

        torch.set_num_threads(1)
        path = os.environ["PEER_INTELLIGENCE_EMBEDDING_PATH"]
        nli = os.environ["PEER_INTELLIGENCE_INTENT_PATH"]
        self.encoder = SentenceTransformer(path, device="cpu", local_files_only=True, trust_remote_code=False)
        self.encoder.max_seq_length = 192
        tokenizer = AutoTokenizer.from_pretrained(nli, local_files_only=True, trust_remote_code=False)
        model = AutoModelForSequenceClassification.from_pretrained(
            nli, local_files_only=True, trust_remote_code=False, use_safetensors=True
        )
        self.intent = pipeline("zero-shot-classification", model=model, tokenizer=tokenizer, device=-1)
        self.topics = self.encode(list(TOPICS.values()))

    def encode(self, texts):
        return self.encoder.encode(texts, normalize_embeddings=True, show_progress_bar=False, batch_size=16)

    def classify(self, texts):
        similarities = np.asarray(self.encode(texts)) @ np.asarray(self.topics).T
        indices = similarities.argmax(axis=1)
        accepted = {
            i: list(TOPICS)[idx]
            for i, idx in enumerate(indices)
            if similarities[i, idx] >= .42
            and similarities[i, idx] - np.partition(similarities[i], -2)[-2] >= .035
        }
        if not accepted:
            return {}
        results = self.intent([texts[i] for i in accepted], candidate_labels=list(INTENTS), batch_size=8)
        return {
            i: (topic, ("learn", "help", "other")[INTENTS.index(result["labels"][0])]
                if result["scores"][0] >= .65 else "other")
            for (i, topic), result in zip(accepted.items(), results)
        }


def utc_stamp(value):
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return stamp.astimezone(timezone.utc) if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def knowledge_estimates(assessments):
    """Bayesian knowledge tracing with fixed priors, updated by reviewed attempts."""
    counts = defaultdict(int)
    mastery = defaultdict(lambda: .30)
    for row in sorted(assessments, key=lambda row: row["at"]):
        topic = row["topic"]
        if topic not in TOPICS:
            continue
        prior = mastery[topic]
        correct = float(row["score"]) >= 75
        known, unknown = (.90, .20) if correct else (.10, .80)
        posterior = prior * known / (prior * known + (1 - prior) * unknown)
        mastery[topic] = posterior + (1 - posterior) * .08
        counts[topic] += 1
    return {topic: round(value, 4) for topic, value in mastery.items() if counts[topic] >= 3}


def profile(payload, classifier):
    now = utc_stamp(payload["now"])
    ignored = set(payload["ignored"])
    seen = {}
    for row in payload["messages"][:120]:
        at = utc_stamp(row["at"])
        if not 0 <= (now - at).total_seconds() <= 90 * 86400:
            continue
        text = " ".join(row["text"].split())[:500]
        if len(text) >= 8:
            seen.setdefault((at.date(), text.casefold()), (at, text))
    observations = list(seen.values())
    labels = classifier([text for _, text in observations]) if observations else {}
    evidence = defaultdict(set)
    long_term, recent, learn, help_topics = (defaultdict(float) for _ in range(4))
    activity_slots = set()
    for at, _ in observations:
        activity_slots.add((at.date(), at.weekday() * 6 + at.hour // 4))
    for i, (topic, intent) in labels.items():
        if topic not in TOPICS or topic in ignored:
            continue
        at, _ = observations[i]
        day = at.date()
        if day in evidence[(topic, intent)]:
            continue
        evidence[(topic, intent)].add(day)
        age = (now - at).total_seconds() / 86400
        long_term[topic] += math.exp(-age / 60)
        recent[topic] += math.exp(-age / 16)
        if intent == "learn":
            learn[topic] += math.exp(-age / 30)
        elif intent == "help":
            help_topics[topic] += math.exp(-age / 30)

    # A weekly-seasonal estimate from repeated hourly buckets, with shrinkage.
    active_days = {day for day, _ in activity_slots}
    slots = defaultdict(float)
    if len(active_days) >= 4:
        for day, slot in activity_slots:
            slots[slot] += math.exp(-(now.date() - day).days / 30)
    peak = max(slots.values(), default=1)
    academic_days = {day for days in evidence.values() for day in days}
    return {
        "topics": {topic: round(.65 * recent[topic] + .35 * weight, 4)
                   for topic, weight in long_term.items()
                   if len(set().union(*(days for (key, _), days in evidence.items() if key == topic))) >= 2},
        "learn": {key: round(value, 4) for key, value in learn.items() if len(evidence[(key, "learn")]) >= 2},
        "help": {key: round(value, 4) for key, value in help_topics.items() if len(evidence[(key, "help")]) >= 2},
        "mastery": {key: val for key, val in knowledge_estimates(payload["assessments"]).items() if key not in ignored},
        "availability": {str(k): round(value / (peak + 2), 4) for k, value in slots.items()},
        "confidence": round(min(1, len(academic_days) / 12), 4),
    }


def train(rows):
    """Train a small outcome model, calibrate on later data, and gate on the newest holdout."""
    rows = sorted(rows, key=lambda row: row["at"])
    if len(rows) < 180:
        return None
    boundaries = (rows[len(rows) * 6 // 10]["at"], rows[len(rows) * 8 // 10]["at"])
    groups = ([r for r in rows if r["at"] < boundaries[0]],
              [r for r in rows if boundaries[0] <= r["at"] < boundaries[1]],
              [r for r in rows if r["at"] >= boundaries[1]])
    if any(len(group) < 25 or len({r["label"] for r in group}) < 2 for group in groups):
        return None
    matrices = [(np.array([r["features"] for r in group], dtype=float),
                 np.array([r["label"] for r in group], dtype=int)) for group in groups]
    if any(x.shape[1] != FEATURE_COUNT or not np.isfinite(x).all() or (x < 0).any() or (x > 1).any()
           for x, _ in matrices):
        return None
    (x_train, y_train), (x_cal, y_cal), (x_test, y_test) = matrices
    fit = LogisticRegression(C=1).fit(x_train, y_train)
    calibrator = LogisticRegression(C=1).fit(fit.decision_function(x_cal).reshape(-1, 1), y_cal)
    probabilities = calibrator.predict_proba(fit.decision_function(x_test).reshape(-1, 1))[:, 1]
    reference = np.repeat(float(y_cal.mean()), len(y_test))
    loss = float(brier_score_loss(y_test, probabilities))
    baseline = float(brier_score_loss(y_test, reference))
    comparisons = defaultdict(list)
    for row, probability in zip(groups[2], probabilities):
        comparisons[row["viewer"]].append((row["label"], probability, row["features"][0]))
    informative = [group for group in comparisons.values() if len({row[0] for row in group}) > 1]
    if loss >= baseline or len(informative) < 5 or calibrator.coef_[0, 0] <= 0:
        return None

    def ndcg(group, key):
        ranked = sorted(group, key=lambda row: row[key], reverse=True)[:10]
        ideal = sorted((r[0] for r in group), reverse=True)[:10]
        return sum(r[0] / math.log2(i + 2) for i, r in enumerate(ranked)) / sum(
            label / math.log2(i + 2) for i, label in enumerate(ideal)
        )

    ranking = float(np.mean([ndcg(group, 1) for group in informative]))
    reference_ranking = float(np.mean([ndcg(group, 2) for group in informative]))
    if ranking < reference_ranking:
        return None
    slope = float(calibrator.coef_[0, 0])
    return {"coefficients": (fit.coef_[0] * slope).tolist(),
            "intercept": float(calibrator.intercept_[0] + fit.intercept_[0] * slope),
            "evaluation": {"brier": loss, "baseline_brier": baseline, "ndcg10": ranking,
                           "baseline_ndcg10": reference_ranking, "holdout": len(y_test),
                           "comparison_users": len(informative)}}


def main():
    classifier = None
    for line in sys.stdin:
        try:
            message = json.loads(line)
            if message["action"] == "profile":
                if classifier is None:
                    classifier = Classifier()
                result = profile(message, classifier.classify)
            elif message["action"] == "train":
                result = train(message["rows"])
            else:
                raise ValueError("Unknown action")
            print(json.dumps({"result": result}, allow_nan=False), flush=True)
        except Exception:
            print('{"error":"Local intelligence processing failed"}', flush=True)


if __name__ == "__main__":
    main()
