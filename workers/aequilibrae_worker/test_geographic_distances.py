"""Compare each geographic matrix with the original ordered-pair calculation."""
import ast
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import data_pipeline
from resident_vmt import haversine_miles, intrazonal_miles


class GeographicDistanceTests(unittest.TestCase):
    # Coincident, nearby and distant points, including an antimeridian crossing.
    lons = np.array([-0., 0., 0.0001, -121.05, 179.99, -179.99])
    lats = np.array([0., -0., 0.0001, 39.2, -12., -12.])
    areas = np.array([0., -1., 0.5, 2., 6., 1.])

    def test_gravity(self):
        n = len(self.lons)
        distance = data_pipeline._haversine_miles
        expected = np.array([
            [0.75 if i == j else max(distance(self.lons[i], self.lats[i], self.lons[j], self.lats[j]), 0.25)
             for j in range(n)] for i in range(n)
        ])
        with patch.object(data_pipeline, "_haversine_miles", wraps=distance) as calls:
            actual = data_pipeline._gravity_distances_miles(self.lons, self.lats)
        self.assertEqual(actual.tobytes(), expected.tobytes())
        self.assertEqual(calls.call_count, n * (n - 1) // 2)

    def test_mode_choice_and_circuity(self):
        n = len(self.lons)
        # Exercise both call sites without starting the worker or its native engine.
        tree = ast.parse(Path(__file__).with_name("main.py").read_text(encoding="utf-8"))
        functions = {f.name: f for f in tree.body if isinstance(f, ast.FunctionDef)}
        for name, areas in (("dist_miles", self.areas), ("straight_mi", None)):
            with self.subTest(matrix=name):
                expected = np.zeros((n, n))
                for i in range(n):
                    for j in range(n):
                        if i != j:
                            expected[i, j] = haversine_miles(self.lons[i], self.lats[i], self.lons[j], self.lats[j])
                        elif areas is not None:
                            expected[i, i] = intrazonal_miles(areas[i])
                assignment = next(node for node in ast.walk(functions["stage_assignment"])
                                  if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
                                  and node.targets[0].id == name)
                calls = Mock(wraps=haversine_miles)
                scope = dict(np=np, n_zones=n, haversine_miles=calls, intrazonal_miles=intrazonal_miles)
                if areas is None:
                    scope.update(lons_cd=self.lons, lats_cd=self.lats)
                else:
                    scope.update(lons=self.lons, lats=self.lats, areas=areas)
                body = [functions["_assignment_distances_miles"], assignment]
                exec(compile(ast.Module(body=body, type_ignores=[]), "main.py", "exec"), scope)
                self.assertEqual(scope[name].tobytes(), expected.tobytes())
                self.assertEqual(calls.call_count, n * (n - 1) // 2)


if __name__ == "__main__":
    unittest.main()
