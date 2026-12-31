import unittest

from slug import slugify


class SlugTest(unittest.TestCase):
    def test_simple(self):
        self.assertEqual(slugify("Hello World"), "hello-world")

    def test_punctuation_and_spaces(self):
        self.assertEqual(slugify("  Hello,  World!  "), "hello-world")

    def test_already_clean(self):
        self.assertEqual(slugify("ready"), "ready")


if __name__ == "__main__":
    unittest.main()
