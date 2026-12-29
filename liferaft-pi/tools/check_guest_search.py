"""Run against a local Full Hub preview with empty document and text folders.

    python3 tools/check_guest_search.py
"""

import http.client
import unittest


class GuestSearch(unittest.TestCase):
    def page(self, path):
        client = http.client.HTTPConnection("127.0.0.1", 8090, timeout=15)
        try:
            client.request("GET", path, headers={"Host": "localhost:8090"})
            response = client.getresponse()
            self.assertEqual(response.status, 200, path)
            return response.read().decode("utf-8")
        finally:
            client.close()

    def test_recovery_without_library_files(self):
        for lang, missing, topics in [
            ("en", "Nothing found", ["water", "food", "bleach"]),
            ("es", "No se encontró nada", ["agua", "comida", "cloro"]),
        ]:
            with self.subTest(lang=lang):
                search = f"/{lang}/search"
                self.assertIn(f'action="{search}"', self.page(f"/{lang}/"))
                blank = self.page(search + "?q=+++")
                miss = self.page(search + "?q=zzxxyyqqpp")
                self.assertNotIn(missing, blank)
                self.assertIn(missing, miss)
                self.assertIn('value="zzxxyyqqpp"', miss)
                for page in [blank, miss]:
                    self.assertNotIn('<ol class="hits">', page)
                    self.assertNotIn(f'href="/{lang}/map?q=', page)
                    for topic in topics:
                        self.assertIn(f'href="{search}?q={topic}"', page)
                    for path in ["guides", "help"]:
                        self.assertIn(f'href="/{lang}/{path}"', page)
                for path in ["guides", "help"]:
                    self.page(f"/{lang}/{path}")
                for topic in topics:
                    results = self.page(f"{search}?q={topic}")
                    self.assertIn('<ol class="hits">', results, topic)
                    self.assertNotIn('class="quick-topics"', results)


if __name__ == "__main__":
    unittest.main()
