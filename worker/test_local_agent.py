import unittest
from local_agent import (FixtureModel, DeepSeekModel, PUBLIC, FINAL, REFERENCE,
                         composer_response, tester_response, json_equal, LocalHTTP)
from local_runner import strict_json


class AdapterTests(unittest.TestCase):
    def test_separate_public_only_sessions_and_structured_responses(self):
        model = FixtureModel()
        public = {'title': 'Receipt summary', 'brief': 'Summarize a receipt',
                  'inputSpec': 'receipt object or null', 'outputSpec': 'summary or null', 'examples': PUBLIC}
        cases, reference = composer_response(model.respond('composer', public))
        solution = tester_response(model.respond('tester', public))
        expected = strict_json(__import__('json').dumps(FINAL))
        expected[0]['input']['receipt']['hash'] += ':Receipt summary'
        expected[0]['output']['hash'] += ':Receipt summary'
        self.assertEqual((cases, reference, solution), (expected, REFERENCE, REFERENCE))
        self.assertNotEqual(model.sessions[0]['sessionId'], model.sessions[1]['sessionId'])
        self.assertEqual(model.sessions[0]['publicChallengeSha256'], model.sessions[1]['publicChallengeSha256'])
        with self.assertRaises(ValueError):
            model.respond('tester', {**public, 'finalCases': FINAL})

    def test_provider_and_invalid_model_fail_closed(self):
        with self.assertRaises(RuntimeError):
            DeepSeekModel().respond('composer', {})
        for raw in [b'{}', b'{"cases":[],"reference":"export function solve(){}"}',
                    b'{"cases":[{"input":1}],"reference":"x"}',
                    b'{"cases":[{"input":1,"output":1}],"reference":"x","checks":"passed"}']:
            with self.assertRaises(ValueError):
                composer_response(raw)
        with self.assertRaises(ValueError):
            tester_response(b'{"solution":"x","passed":true}')
        for raw in [b'{"outputs":[],"outputs":[]}', b'{"outputs":[NaN]}']:
            with self.assertRaises(ValueError):
                strict_json(raw)

    def test_trusted_json_checker(self):
        self.assertFalse(json_equal(True, 1))
        self.assertFalse(json_equal(None, False))
        self.assertFalse(json_equal('9007199254740993', 9007199254740993))
        self.assertFalse(json_equal([1, 2], [2, 1]))
        self.assertTrue(json_equal({'b': [1], 'a': None}, {'a': None, 'b': [1]}))

    def test_only_loopback_http_without_redirects_or_proxy(self):
        for url in ['https://127.0.0.1:3', 'http://localhost:3', 'http://1.1.1.1:3',
                    'http://user@127.0.0.1:3', 'http://127.0.0.1:3/path']:
            with self.assertRaises(ValueError):
                LocalHTTP(url, 'x' * 32)


if __name__ == '__main__':
    unittest.main()
