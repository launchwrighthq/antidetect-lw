"""The fake origins of fake_proxy.py that proxy_route_probe.py needs: a download
that loses its connection, and a server with an incomplete certificate chain."""

import http.client
import shutil
import ssl
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD))
from fake_proxy import CUT_BODY, CUT_PATH, FakeProxy, incomplete_chain  # noqa: E402

ISSUER_URL = "http://issuer.test/unique.crt"


class FakeProxyTest(unittest.TestCase):
    def setUp(self):
        self.proxy = FakeProxy("test", {})
        self.addCleanup(self.proxy.close)

    def get(self, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.proxy.port, timeout=5)
        self.addCleanup(connection.close)
        connection.request("GET", "http://files.test" + CUT_PATH, headers=headers or {})
        return connection.getresponse()

    def test_a_cut_download_ends_early_and_a_range_gives_the_rest(self):
        first = self.get()
        self.assertEqual((first.status, first.headers["ETag"]), (200, '"cut-1"'))
        with self.assertRaises(http.client.IncompleteRead) as cut:
            first.read()
        part = cut.exception.partial
        rest = self.get({"Range": "bytes=%d-" % len(part)})
        self.assertEqual(rest.status, 206)
        self.assertEqual(part + rest.read(), CUT_BODY)
        self.assertEqual(self.proxy.methods("files.test", CUT_PATH), ["GET", "GET"])

    @unittest.skipUnless(shutil.which("openssl"), "no openssl on PATH")
    def test_the_chain_names_the_place_of_the_issuer_and_lacks_it(self):
        work = tempfile.mkdtemp(prefix="fake-proxy-")
        self.addCleanup(shutil.rmtree, work)
        self.proxy.tls = incomplete_chain(work, "chain.test", ISSUER_URL)
        # Only a client that already holds the issuer can verify the chain.
        client = ssl.create_default_context(cafile=str(Path(work) / "issuer.pem"))
        connection = http.client.HTTPConnection("127.0.0.1", self.proxy.port, timeout=5)
        self.addCleanup(connection.close)
        connection.set_tunnel("chain.test", 443)
        connection.connect()
        with client.wrap_socket(connection.sock, server_hostname="chain.test") as origin:
            leaf = origin.getpeercert(binary_form=True)
        text = subprocess.run(["openssl", "x509", "-inform", "DER", "-noout", "-text"], input=leaf,
                              capture_output=True, check=True).stdout.decode()
        self.assertIn("CA Issuers - URI:" + ISSUER_URL, text)
        self.assertIn("DNS:chain.test", text)
        self.assertEqual(self.proxy.hosts("connect"), {"chain.test"})


if __name__ == "__main__":
    unittest.main()
