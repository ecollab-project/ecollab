import unittest

from intelligence import profile, train, utc_stamp


class PeerIntelligenceTest(unittest.TestCase):
    def test_profile_respects_repeated_days_and_ignored_topics(self):
        data = {
            "now": "2026-12-01T15:00:00+08:00",
            "ignored": [],
            "messages": [
                {"at": f"2026-11-{day}T13:00:00Z", "text": text}
                for day, text in [
                    (14, "Can you teach me SQL joins?"),
                    (21, "Can you teach me SQL joins?"),
                    (21, "Can you teach me SQL joins?"),
                    (28, "Can you teach me SQL joins?"),
                    (29, "I am interested in Java"),
                    (29, "I am interested in Java too"),
                ]
            ],
            "assessments": [
                {"topic": "php", "score": 90, "at": f"2026-11-{day} 01:00:00"}
                for day in (10, 14, 25)
            ],
        }

        def classifier(texts):
            return {i: ("sql", "learn") if "SQL" in text else ("java", "other")
                    for i, text in enumerate(texts)}

        self.assertEqual(utc_stamp(data["now"]).hour, 7)
        result = profile(data, classifier)
        self.assertEqual(set(result["topics"]), {"sql"})
        self.assertEqual(set(result["learn"]), {"sql"})
        self.assertGreater(result["mastery"]["php"], .8)
        self.assertGreater(max(result["availability"].values()), .3)
        self.assertNotIn("Can you teach", str(result))
        data["ignored"] = ["sql", "php"]
        corrected = profile(data, classifier)
        self.assertFalse(corrected["learn"])
        self.assertFalse(corrected["mastery"])

    def test_train_gates_sparse_or_non_predictive_outcomes(self):
        self.assertIsNone(train([]))
        rows = [
            {"at": f"{i:04d}", "viewer": (i // 2) % 10,
             "features": [.5, i % 2, .6, .4, .7], "label": i % 2}
            for i in range(300)
        ]
        accepted = train(rows)
        self.assertIsNotNone(accepted)
        self.assertEqual(len(accepted["coefficients"]), 5)
        result = accepted["evaluation"]
        self.assertLess(result["brier"], result["baseline_brier"])
        self.assertGreater(result["ndcg10"], result["baseline_ndcg10"])
        for row in rows:
            row["features"] = [.5] * 5
        self.assertIsNone(train(rows))


if __name__ == "__main__":
    unittest.main()
