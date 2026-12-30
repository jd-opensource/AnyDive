from __future__ import annotations

import unittest
from collections import Counter

from benchmarks.core.episodes import load_episodes, parse_int_ranges, stratified_subset
from benchmarks.core.schema import EpisodeSpec
from benchmarks.envs import resolve_split_path


class EpisodeConfigTests(unittest.TestCase):
    def test_parse_int_ranges(self) -> None:
        self.assertEqual(parse_int_ranges("0-2,5,7-8"), [0, 1, 2, 5, 7, 8])
        with self.assertRaises(ValueError):
            parse_int_ranges("5-2")

    def test_libero_official_2000_episodes(self) -> None:
        eps = load_episodes(resolve_split_path("libero", "all"), benchmark="libero")
        self.assertEqual(len(eps), 2000)
        counts = Counter(e.data_source for e in eps)
        self.assertEqual(
            dict(counts),
            {"libero_goal": 500, "libero_spatial": 500, "libero_object": 500, "libero_10": 500},
        )
        sub_a = stratified_subset(eps, total=200, seed=42)
        sub_b = stratified_subset(eps, total=200, seed=42)
        self.assertEqual(len(sub_a), 200)
        self.assertEqual([e.env_args for e in sub_a], [e.env_args for e in sub_b])
        self.assertEqual(
            dict(Counter(e.data_source for e in sub_a)),
            {"libero_goal": 50, "libero_spatial": 50, "libero_object": 50, "libero_10": 50},
        )

    def test_subset_redistributes_quota_from_exhausted_sources(self) -> None:
        episodes = [
            EpisodeSpec("libero", source, "libero", {}, index=index)
            for source, count in (("goal", 1), ("object", 6), ("spatial", 6))
            for index in range(count)
        ]
        subset = stratified_subset(episodes, total=9, seed=42)
        self.assertEqual(Counter(ep.data_source for ep in subset), {"goal": 1, "object": 4, "spatial": 4})
        self.assertEqual(len({ep.uid for ep in subset}), 9)
        self.assertEqual(subset, stratified_subset(episodes, total=9, seed=42))

    def test_robodojo_official_328_episodes(self) -> None:
        eps = load_episodes(resolve_split_path("robodojo", "all"), benchmark="robodojo")
        self.assertEqual(len(eps), 328)
        counts = Counter(e.data_source for e in eps)
        self.assertEqual(dict(counts), {"general_pickup": 163, "align_blocks": 165})
        set0_ids = {
            e.env_args["layout_id"]
            for e in eps
            if e.data_source == "general_pickup" and e.env_args["layout_set"] == 0
        }
        set1_ids = {
            e.env_args["layout_id"]
            for e in eps
            if e.data_source == "general_pickup" and e.env_args["layout_set"] == 1
        }
        self.assertNotIn(29, set0_ids)
        self.assertNotIn(5, set1_ids)
        self.assertEqual(len(set0_ids), 54)
        self.assertEqual(len(set1_ids), 54)


if __name__ == "__main__":
    unittest.main()
