"""Test the Actions step without network access or real credentials."""
import contextlib
import io
import json
import os
from pathlib import Path
import textwrap
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

WORKFLOW = Path(__file__).resolve().parents[1] / 'workflows' / 'supabase-daily-readonly.yml'
SHELL = textwrap.dedent(WORKFLOW.read_text().split('        run: |\n', 1)[1])
SOURCE = SHELL.split("python3 - <<'PY'\n", 1)[1].rsplit('\nPY', 1)[0]
FAKE_URL = 'https://abcdefghijklmnopqrst.supabase.co'
FAKE_TOKEN = 'sbp_fc_synthetic_test_token'


class Response:
    status = 201
    def __init__(self, body):
        self.body = body
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
    def read(self):
        return self.body


class WorkflowTests(unittest.TestCase):
    def run_step(self, opener, env=None):
        stdout = io.StringIO()
        secrets = {'SUPABASE_PROJECT_URL': FAKE_URL, 'SUPABASE_DATABASE_READ_TOKEN': FAKE_TOKEN}
        if env is not None:
            secrets.update(env)
        with patch.dict(os.environ, secrets, clear=True), patch('urllib.request.build_opener', return_value=opener) as build, contextlib.redirect_stdout(stdout):
            try:
                exec(compile(SOURCE, str(WORKFLOW), 'exec'), {'__name__': '__workflow_test__'})
                result = None
            except SystemExit as exc:
                result = str(exc)
        return result, stdout.getvalue(), build

    def test_success_queries_a_real_table_without_emitting_data(self):
        class Opener:
            def open(self, request, timeout):
                self.request, self.timeout = request, timeout
                return Response(b'[{"probe":1}]')
        opener = Opener()
        result, output, build = self.run_step(opener)
        self.assertIsNone(result)
        self.assertEqual(opener.timeout, 30)
        self.assertEqual(opener.request.full_url, 'https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/database/query/read-only')
        self.assertEqual(json.loads(opener.request.data), {'query': 'SELECT 1 AS probe FROM public.employees LIMIT 1', 'disable_statement_timeout': False})
        self.assertNotIn(FAKE_TOKEN, output)
        handler = build.call_args.args[0]
        self.assertIsNone(handler.redirect_request(None, None, 302, '', {}, 'https://example.invalid'))

    def test_empty_table_is_still_a_successful_database_query(self):
        class Opener:
            def open(self, request, timeout):
                return Response(b'[]')
        result, _, _ = self.run_step(Opener())
        self.assertIsNone(result)

    def test_missing_or_overprivileged_token_never_sends_request(self):
        for token in ('', 'sbp_classic_synthetic', 'service_role'):
            class Opener:
                def open(self, request, timeout):
                    raise AssertionError('request must not be sent')
            result, output, _ = self.run_step(Opener(), {'SUPABASE_DATABASE_READ_TOKEN': token})
            self.assertIn('scoped personal access token', result)
            self.assertNotIn(token or FAKE_TOKEN, output)

    def test_failed_requests_do_not_expose_sensitive_details(self):
        for error in (HTTPError(FAKE_URL, 403, FAKE_TOKEN, {}, None), URLError(FAKE_TOKEN)):
            class Opener:
                def open(self, request, timeout):
                    raise error
            result, output, _ = self.run_step(Opener())
            self.assertIn('failed', result)
            self.assertNotIn(FAKE_TOKEN, result + output)

    def test_unexpected_response_fails(self):
        class Opener:
            def open(self, request, timeout):
                return Response(b'[{"probe":2}]')
        result, _, _ = self.run_step(Opener())
        self.assertIn('unexpected query response', result)


if __name__ == '__main__':
    unittest.main()
