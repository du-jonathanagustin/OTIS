"""Bounded requests to the local demo only."""
import json
from http.client import HTTPConnection


def request(port, path, method="GET", body=None):
    """Never use proxy environment variables or follow redirects."""
    connection = HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        headers = {"Origin": f"http://127.0.0.1:{port}"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        connection.request(method, path, None if body is None else json.dumps(body), headers)
        response = connection.getresponse()
        raw = response.read(4_194_305)
        if len(raw) > 4_194_304:
            raise RuntimeError("Local response exceeded the test size limit")
        return response.status, raw.decode("utf-8")
    finally:
        connection.close()
