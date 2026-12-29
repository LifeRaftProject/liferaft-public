import unittest
from pathlib import PurePosixPath

from make_text import unique_stems


class SelectionTest(unittest.TestCase):
    def test_selected_names(self):
        cases = [
            ((), True),
            (("town.html",), True),
            (("town.pdf", "town.html"), False),
            (("town.html", "town.pdf"), False),
            (("town.pdf", "Town.html"), False),
            (("town.one.pdf", "town.one.html"), False),
            (("town.one.pdf", "town.two.html"), True),
            (("town.pdf", "town.html", "oak.pdf"), False),
            (("Town.pdf", "town.html"), False),
            (("TOWN.pdf", "Town.pdf"), False),
            (("Stra\u00dfe.pdf", "STRASSE.html"), False),
        ]
        for names, expected in cases:
            with self.subTest(names=names):
                self.assertEqual(unique_stems(list(map(PurePosixPath, names))), expected)
