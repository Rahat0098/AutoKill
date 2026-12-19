from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        code=200; body=b'ok'
        if self.path.startswith('/403empty'): code=403; body=b''
        elif self.path.startswith('/403body'): code=403; body=b'<html><body><h1>Forbidden</h1><p>blocked by test</p></body></html>'
        elif self.path.startswith('/404'): code=404; body=b'<html><body><h1>Not Found</h1></body></html>'
        elif self.path.startswith('/404empty'): code=404; body=b''
        elif self.path.startswith('/500'): code=500; body=b'<html><body><h1>Server Error</h1></body></html>'
        elif self.path.startswith('/500empty'): code=500; body=b''
        elif self.path.startswith('/429'): code=429; body=b'<html><body>Too Many Requests</body></html>'
        elif self.path.startswith('/503'): code=503; body=b'<html><body>Service Unavailable</body></html>'
        self.send_response(code); self.send_header('Content-Type','text/html'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self,*a): pass
HTTPServer(('127.0.0.1',8791),H).serve_forever()
