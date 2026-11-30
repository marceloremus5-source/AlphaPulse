"""A small WebSocket client (RFC 6455) using only the Python standard library, used by feed.py.

Supports text and binary messages, fragmented messages, ping/pong and close. Reads keep partial
frames in a buffer, so a read timeout never loses data and the caller can poll on a short timeout.
"""
import base64
import hashlib
import os
import socket
import ssl
import struct
import threading
import time
import urllib.parse

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


class WSClosed(Exception):
    pass


class WS:
    def __init__(self, url, timeout=15, headers=None):
        u = urllib.parse.urlparse(url)
        port = u.port or (443 if u.scheme == "wss" else 80)
        sock = socket.create_connection((u.hostname, port), timeout=timeout)
        if u.scheme == "wss":
            sock = ssl.create_default_context().wrap_socket(sock, server_hostname=u.hostname)
        self.sock, self.buf, self.parts = sock, b"", []
        self.wlock = threading.Lock()
        self.last_rx = time.time()
        key = base64.b64encode(os.urandom(16)).decode()
        path = (u.path or "/") + ("?" + u.query if u.query else "")
        extra = "".join("%s: %s\r\n" % kv for kv in (headers or {}).items())
        sock.sendall(("GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                      "Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\nUser-Agent: AlphaPulse\r\n%s\r\n"
                      % (path, u.hostname, key, extra)).encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = sock.recv(4096)
            if not chunk:
                raise WSClosed("The server closed the connection during the handshake.")
            head += chunk
            if len(head) > 65536:
                raise WSClosed("Bad handshake.")
        head, _, self.buf = head.partition(b"\r\n\r\n")
        lines = head.decode("latin-1").split("\r\n")
        parts = lines[0].split()
        if len(parts) < 2 or parts[1] != "101":
            raise WSClosed("The server refused the stream (%s)." % lines[0])
        hdrs = {k.strip().lower(): v.strip() for k, _, v in (ln.partition(":") for ln in lines[1:])}
        want = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        if hdrs.get("sec-websocket-accept") != want:
            raise WSClosed("The server's handshake reply did not match.")

    def settimeout(self, t):
        self.sock.settimeout(t)

    def _send(self, op, data):
        mask, n = os.urandom(4), len(data)
        hdr = bytes([0x80 | op])
        if n < 126:
            hdr += bytes([0x80 | n])
        elif n < 65536:
            hdr += bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            hdr += bytes([0x80 | 127]) + struct.pack(">Q", n)
        body = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
        with self.wlock:
            self.sock.sendall(hdr + mask + body)

    def send(self, text):
        self._send(1, text.encode())

    def ping(self):
        self._send(9, b"pulse")

    def close(self):
        try:
            self._send(8, struct.pack(">H", 1000))
        except Exception:
            pass
        try:
            self.sock.close()
        except Exception:
            pass

    def _parse(self):
        """One complete frame from the buffer, or None if it hasn't all arrived yet."""
        b = self.buf
        if len(b) < 2:
            return None
        n, i = b[1] & 0x7F, 2
        if n == 126:
            if len(b) < 4:
                return None
            n, i = struct.unpack(">H", b[2:4])[0], 4
        elif n == 127:
            if len(b) < 10:
                return None
            n, i = struct.unpack(">Q", b[2:10])[0], 10
        mask = None
        if b[1] & 0x80:
            if len(b) < i + 4:
                return None
            mask, i = b[i:i + 4], i + 4
        if len(b) < i + n:
            return None
        data, self.buf = b[i:i + n], b[i + n:]
        if mask:
            data = bytes(x ^ mask[j & 3] for j, x in enumerate(data))
        return bool(b[0] & 0x80), b[0] & 0x0F, data

    def recv(self):
        """The next message as text. Raises socket.timeout when nothing arrives in time (nothing is lost)."""
        while True:
            fr = self._parse()
            if fr is None:
                chunk = self.sock.recv(65536)
                if not chunk:
                    raise WSClosed("The server closed the stream.")
                self.buf += chunk
                continue
            self.last_rx = time.time()
            fin, op, data = fr
            if op == 9:
                self._send(10, data)
                continue
            if op == 10:
                continue
            if op == 8:
                code = struct.unpack(">H", data[:2])[0] if len(data) >= 2 else 1005
                raise WSClosed("The server closed the stream (%d %s)." % (code, data[2:].decode("utf-8", "replace")))
            self.parts.append(data)
            if fin:
                msg, self.parts = b"".join(self.parts), []
                return msg.decode("utf-8", "replace")
