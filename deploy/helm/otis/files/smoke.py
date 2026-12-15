"""Exercise the same web proxy that a browser uses, with no cookies or credentials."""
import http.client
import json


def probe(path, expected):
    connection = http.client.HTTPConnection("web", 8080, timeout=12)
    try:
        connection.request("GET", path)
        response = connection.getresponse()
        if response.status != expected:
            raise SystemExit(f"{path} returned HTTP {response.status}, expected {expected}")
        return response.read(4096)
    finally:
        connection.close()


def main():
    if probe("/healthz", 200).strip() != b"ok":
        raise SystemExit("Unexpected web health response")
    result = json.loads(probe("/api/ready", 200))
    if result.get("publicationReady") is not True or result.get("modelReady") is not True:
        raise SystemExit("Publication and inference must both be ready")
    probe("/api/v1/auth/session", 401)
    print("Web, publication, inference and unauthenticated access checks passed")


if __name__ == "__main__":
    main()
