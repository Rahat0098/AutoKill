package com.autokill.engine;

import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * Per-worker HTTP proxy endpoint for authenticated upstream HTTP/SOCKS5
 * proxies. The browser only sees localhost; credentials never enter page JS.
 */
final class AuthenticatedProxyRelay implements Closeable {
    private static final int MAX_HEADER = 64 * 1024;
    private static final int CONNECT_TIMEOUT_MS = 20_000;
    private static final int SOCKET_TIMEOUT_MS = 60_000;

    private final URI upstream;
    private final ServerSocket listener;
    private final ExecutorService clients = Executors.newCachedThreadPool();
    private volatile boolean closed;

    private AuthenticatedProxyRelay(URI upstream) throws IOException {
        this.upstream = upstream;
        listener = new ServerSocket(0, 16, java.net.InetAddress.getLoopbackAddress());
        Thread acceptor = new Thread(this::acceptLoop, "autokill-proxy-relay");
        acceptor.setDaemon(true);
        acceptor.start();
    }

    static AuthenticatedProxyRelay start(String proxy) throws Exception {
        URI uri = URI.create(proxy);
        String scheme = lower(uri.getScheme());
        if (!"http".equals(scheme) && !"socks5".equals(scheme)) {
            throw new IllegalArgumentException("unsupported authenticated proxy scheme: " + scheme);
        }
        if (uri.getHost() == null || uri.getPort() <= 0 || uri.getRawUserInfo() == null) {
            throw new IllegalArgumentException("authenticated proxy needs host, port and credentials");
        }
        return new AuthenticatedProxyRelay(uri);
    }

    int port() {
        return listener.getLocalPort();
    }

    private void acceptLoop() {
        while (!closed) {
            try {
                Socket client = listener.accept();
                clients.execute(() -> handle(client));
            } catch (IOException ignored) {
                if (!closed) break;
            }
        }
    }

    private void handle(Socket client) {
        Socket upstreamSocket = null;
        try (Socket c = client) {
            c.setSoTimeout(SOCKET_TIMEOUT_MS);
            Header request = readHeader(c.getInputStream());
            if (request == null) return;
            String[] first = request.firstLine.split("\\s+", 3);
            if (first.length < 2) {
                writeResponse(c.getOutputStream(), 400, "Bad Request");
                return;
            }
            boolean connect = "CONNECT".equalsIgnoreCase(first[0]);
            Target target = connect
                    ? parseHostPort(first[1], 443)
                    : targetFromRequest(first[1], request.headers);
            if (target == null) {
                writeResponse(c.getOutputStream(), 400, "Target unavailable");
                return;
            }

            upstreamSocket = openTunnel(target);
            upstreamSocket.setSoTimeout(SOCKET_TIMEOUT_MS);
            OutputStream toUpstream = upstreamSocket.getOutputStream();
            if (connect) {
                writeResponse(c.getOutputStream(), 200, "Connection Established");
            } else {
                String path = requestPath(first[1]);
                StringBuilder rebuilt = new StringBuilder();
                rebuilt.append(first[0]).append(' ').append(path).append(" HTTP/1.1\r\n");
                for (Map.Entry<String, String> entry : request.headers.entrySet()) {
                    String key = entry.getKey();
                    if ("proxy-connection".equalsIgnoreCase(key)
                            || "proxy-authorization".equalsIgnoreCase(key)) continue;
                    rebuilt.append(key).append(": ").append(entry.getValue()).append("\r\n");
                }
                rebuilt.append("Connection: close\r\n\r\n");
                toUpstream.write(rebuilt.toString().getBytes(StandardCharsets.ISO_8859_1));
                toUpstream.flush();
            }
            tunnel(c, upstreamSocket);
        } catch (Throwable ignored) {
            // The browser receives a failed proxy connection and the workflow
            // retry/rotation logic handles the tab.
        } finally {
            closeQuietly(upstreamSocket);
        }
    }

    private Socket openTunnel(Target target) throws Exception {
        String scheme = lower(upstream.getScheme());
        Socket socket = new Socket();
        socket.connect(new InetSocketAddress(upstream.getHost(), upstream.getPort()),
                CONNECT_TIMEOUT_MS);
        if ("socks5".equals(scheme)) socks5Connect(socket, target);
        else httpConnect(socket, target);
        return socket;
    }

    private void httpConnect(Socket socket, Target target) throws Exception {
        OutputStream out = socket.getOutputStream();
        String request = "CONNECT " + target.host + ":" + target.port
                + " HTTP/1.1\r\nHost: " + target.host + ":" + target.port
                + "\r\nProxy-Connection: Keep-Alive\r\nProxy-Authorization: Basic "
                + basicAuth(upstream.getRawUserInfo()) + "\r\n\r\n";
        out.write(request.getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
        Header response = readHeader(socket.getInputStream());
        if (response == null || response.statusCode < 200 || response.statusCode >= 300) {
            throw new IOException("upstream HTTP proxy refused CONNECT");
        }
    }

    private void socks5Connect(Socket socket, Target target) throws Exception {
        InputStream in = socket.getInputStream();
        OutputStream out = socket.getOutputStream();
        String[] credentials = credentials(upstream.getRawUserInfo());
        boolean auth = !credentials[0].isEmpty() || !credentials[1].isEmpty();
        out.write(auth ? new byte[]{5, 2, 0, 2} : new byte[]{5, 1, 0});
        out.flush();
        if (readByte(in) != 5) throw new IOException("invalid SOCKS5 greeting");
        int method = readByte(in);
        if (method == 2) {
            byte[] user = credentials[0].getBytes(StandardCharsets.UTF_8);
            byte[] pass = credentials[1].getBytes(StandardCharsets.UTF_8);
            if (user.length > 255 || pass.length > 255) throw new IOException("SOCKS credentials too long");
            out.write(new byte[]{1, (byte) user.length});
            out.write(user);
            out.write((byte) pass.length);
            out.write(pass);
            out.flush();
            if (readByte(in) != 1 || readByte(in) != 0) {
                throw new IOException("SOCKS5 authentication failed");
            }
        } else if (method != 0) {
            throw new IOException("SOCKS5 proxy rejected authentication methods");
        }

        byte[] host = target.host.getBytes(StandardCharsets.UTF_8);
        if (host.length > 255) throw new IOException("target hostname too long");
        out.write(new byte[]{5, 1, 0, 3, (byte) host.length});
        out.write(host);
        out.write((target.port >>> 8) & 0xff);
        out.write(target.port & 0xff);
        out.flush();
        if (readByte(in) != 5) throw new IOException("invalid SOCKS5 response");
        int status = readByte(in);
        readByte(in); // RSV
        int type = readByte(in);
        int addressLength = type == 1 ? 4 : type == 4 ? 16 : readByte(in);
        readFully(in, addressLength + 2);
        if (status != 0) throw new IOException("SOCKS5 CONNECT failed: " + status);
    }

    private static void tunnel(Socket client, Socket upstream) throws Exception {
        ExecutorService one = Executors.newSingleThreadExecutor();
        try {
            Future<?> reverse = one.submit(() -> copy(upstream, client));
            copy(client, upstream);
            reverse.get();
        } finally {
            one.shutdownNow();
        }
    }

    private static void copy(Socket from, Socket to) {
        try {
            byte[] buffer = new byte[16 * 1024];
            int n;
            while ((n = from.getInputStream().read(buffer)) >= 0) {
                to.getOutputStream().write(buffer, 0, n);
                to.getOutputStream().flush();
            }
        } catch (IOException ignored) {
        }
    }

    private static Header readHeader(InputStream in) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int previous = -1;
        int current;
        while (bytes.size() < MAX_HEADER && (current = in.read()) >= 0) {
            bytes.write(current);
            if (previous == '\r' && current == '\n') {
                byte[] value = bytes.toByteArray();
                int length = value.length;
                if (length >= 4 && value[length - 4] == '\r' && value[length - 3] == '\n'
                        && value[length - 2] == '\r' && value[length - 1] == '\n') {
                    return parseHeader(value);
                }
            }
            previous = current;
        }
        throw new IOException("proxy header too large or incomplete");
    }

    private static Header parseHeader(byte[] raw) {
        String text = new String(raw, StandardCharsets.ISO_8859_1);
        String[] lines = text.split("\\r\\n");
        Header header = new Header(lines.length == 0 ? "" : lines[0]);
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon > 0) header.headers.put(lines[i].substring(0, colon).trim(),
                    lines[i].substring(colon + 1).trim());
        }
        return header;
    }

    private static Target targetFromRequest(String value, Map<String, String> headers) {
        try {
            URI uri = URI.create(value);
            if (uri.getHost() != null) {
                return new Target(uri.getHost(), uri.getPort() > 0 ? uri.getPort() : 80);
            }
        } catch (Throwable ignored) {
        }
        String host = header(headers, "Host");
        return host == null ? null : parseHostPort(host, 80);
    }

    private static String requestPath(String value) {
        try {
            URI uri = URI.create(value);
            String path = uri.getRawPath();
            if (path == null || path.isEmpty()) path = "/";
            return path + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery());
        } catch (Throwable ignored) {
            return value.startsWith("/") ? value : "/";
        }
    }

    private static Target parseHostPort(String value, int defaultPort) {
        String v = value.trim();
        if (v.startsWith("[")) {
            int end = v.indexOf(']');
            if (end > 0) {
                int port = end + 1 < v.length() && v.charAt(end + 1) == ':'
                        ? parsePort(v.substring(end + 2), defaultPort) : defaultPort;
                return new Target(v.substring(1, end), port);
            }
        }
        int colon = v.lastIndexOf(':');
        if (colon > 0 && v.indexOf(':') == colon) {
            return new Target(v.substring(0, colon), parsePort(v.substring(colon + 1), defaultPort));
        }
        return v.isEmpty() ? null : new Target(v, defaultPort);
    }

    private static int parsePort(String value, int fallback) {
        try {
            int port = Integer.parseInt(value);
            return port > 0 && port <= 65535 ? port : fallback;
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    private static String header(Map<String, String> headers, String name) {
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (name.equalsIgnoreCase(entry.getKey())) return entry.getValue();
        }
        return null;
    }

    private static String basicAuth(String userInfo) throws Exception {
        String[] pair = credentials(userInfo);
        return Base64.encodeToString((pair[0] + ":" + pair[1]).getBytes(StandardCharsets.UTF_8),
                Base64.NO_WRAP);
    }

    private static String[] credentials(String userInfo) throws Exception {
        if (userInfo == null) return new String[]{"", ""};
        int colon = userInfo.indexOf(':');
        String user = colon < 0 ? userInfo : userInfo.substring(0, colon);
        String pass = colon < 0 ? "" : userInfo.substring(colon + 1);
        return new String[]{URLDecoder.decode(user, "UTF-8"), URLDecoder.decode(pass, "UTF-8")};
    }

    private static int readByte(InputStream in) throws IOException {
        int value = in.read();
        if (value < 0) throw new IOException("proxy connection closed");
        return value;
    }

    private static void readFully(InputStream in, int count) throws IOException {
        byte[] buffer = new byte[Math.min(1024, Math.max(1, count))];
        int remaining = count;
        while (remaining > 0) {
            int n = in.read(buffer, 0, Math.min(buffer.length, remaining));
            if (n < 0) throw new IOException("proxy connection closed");
            remaining -= n;
        }
    }

    private static String lower(String value) {
        return value == null ? "" : value.toLowerCase(Locale.US);
    }

    private static void writeResponse(OutputStream out, int code, String message)
            throws IOException {
        out.write(("HTTP/1.1 " + code + " " + message + "\r\n"
                + "Connection: close\r\nContent-Length: 0\r\n\r\n")
                .getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
    }

    private static void closeQuietly(Socket socket) {
        if (socket != null) {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
    }

    @Override
    public void close() {
        closed = true;
        try {
            listener.close();
        } catch (IOException ignored) {
        }
        clients.shutdownNow();
    }

    private static final class Header {
        final String firstLine;
        final Map<String, String> headers = new HashMap<>();
        int statusCode;

        Header(String firstLine) {
            this.firstLine = firstLine;
            String[] parts = firstLine.split("\\s+");
            if (parts.length > 1) {
                try {
                    statusCode = Integer.parseInt(parts[1]);
                } catch (NumberFormatException ignored) {
                }
            }
        }
    }

    private static final class Target {
        final String host;
        final int port;

        Target(String host, int port) {
            this.host = host;
            this.port = port;
        }
    }
}
