import unittest

from canvas_fit import fitted, layout_problems, parse_eval, status


def node(id, x, y, w, h, type="text", label=None):
    n = {"id": id, "type": type, "x": x, "y": y, "width": w, "height": h}
    if label:
        n["label"] = label
    return n


class Heights(unittest.TestCase):
    def test_fitted_rounds_up_with_padding(self):
        self.assertEqual(fitted(164), 200)
        self.assertEqual(fitted(176), 200)
        self.assertEqual(fitted(177), 220)

    def test_status(self):
        self.assertEqual(status(200, 288), "clips")
        self.assertEqual(status(200, 164), "ok")
        self.assertEqual(status(320, 140), "slack")
        self.assertEqual(status(200, None), "not rendered")


class Layout(unittest.TestCase):
    def test_overlap_and_group_edge(self):
        nodes = [
            node("g", 0, 0, 600, 300, type="group", label="Row"),
            node("a", 40, 40, 520, 200),
            node("b", 40, 220, 520, 200),
        ]
        self.assertEqual(
            layout_problems(nodes), ["a overlaps b", "b sticks out of group Row"]
        )

    def test_clean_grid(self):
        nodes = [
            node("g", 0, 0, 1200, 280, type="group"),
            node("a", 40, 40, 520, 200),
            node("b", 620, 40, 520, 200),
            node("free", 0, 400, 400, 200),
        ]
        self.assertEqual(layout_problems(nodes), [])


class Eval(unittest.TestCase):
    def test_parse_eval(self):
        self.assertEqual(parse_eval('noise\n=> {"nodes": []}\n'), {"nodes": []})
        with self.assertRaises(ValueError):
            parse_eval("Error: Obsidian is not running")


if __name__ == "__main__":
    unittest.main()
