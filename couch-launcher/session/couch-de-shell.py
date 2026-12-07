#!/usr/bin/env python3
"""
Couch DE Native Desktop Shell Host (couch-de-shell.py)

Hosts the Couch DE interface as a native, borderless, hardware-accelerated
Linux desktop shell surface using GTK + WebKitGTK (preferred) or PyQt6 WebEngine,
eliminating external browser chrome when running as a standalone Linux DE.
Falls back cleanly with exit code 42 so launcher.py can use Chromium/Firefox kiosk
if neither WebKitGTK nor PyQt6 WebEngine is installed on the host.
"""
import argparse
import os
import signal
import sys


def run_webkitgtk(url: str, title: str, fullscreen: bool) -> int:
    try:
        import gi
        for ver in ("4.1", "4.0"):
            try:
                gi.require_version("Gtk", "3.0")
                gi.require_version("WebKit2", ver)
                break
            except ValueError:
                continue
        from gi.repository import Gdk, Gtk, WebKit2  # type: ignore
    except Exception:
        return 42

    Gtk.init(sys.argv)
    win = Gtk.Window(title=title)
    win.set_role("couch-de-shell")
    win.set_wmclass("couch-de-shell", "CouchDE")
    win.set_decorated(False)
    win.set_app_paintable(True)

    # Dark base background to prevent white flash during compositor startup
    rgba = Gdk.RGBA()
    rgba.parse("#0c0e14")
    win.override_background_color(Gtk.StateFlags.NORMAL, rgba)

    settings = WebKit2.Settings()
    settings.set_enable_javascript(True)
    settings.set_enable_webgl(True)
    settings.set_enable_accelerated_2d_canvas(True)
    settings.set_enable_media_stream(True)
    settings.set_media_playback_requires_user_gesture(False)
    settings.set_enable_developer_extras(os.environ.get("COUCH_DE_DEVTOOLS") == "1")
    settings.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.ALWAYS)

    webview = WebKit2.WebView.new_with_settings(settings)
    webview.set_background_color(rgba)
    webview.load_uri(url)

    win.add(webview)
    win.connect("destroy", Gtk.main_quit)

    signal.signal(signal.SIGINT, lambda *_: Gtk.main_quit())
    signal.signal(signal.SIGTERM, lambda *_: Gtk.main_quit())

    win.show_all()
    if fullscreen:
        win.fullscreen()
    else:
        win.maximize()

    Gtk.main()
    return 0


def run_qtwebengine(url: str, title: str, fullscreen: bool) -> int:
    try:
        from PyQt6.QtCore import Qt, QUrl  # type: ignore
        from PyQt6.QtGui import QColor  # type: ignore
        from PyQt6.QtWebEngineCore import QWebEngineSettings  # type: ignore
        from PyQt6.QtWebEngineWidgets import QWebEngineView  # type: ignore
        from PyQt6.QtWidgets import QApplication  # type: ignore
    except Exception:
        return 42

    app = QApplication(sys.argv)
    app.setApplicationName("couch-de-shell")
    app.setDesktopFileName("org.couchde.shell")

    view = QWebEngineView()
    view.setWindowTitle(title)
    view.setWindowFlags(Qt.WindowType.FramelessWindowHint)
    view.page().setBackgroundColor(QColor("#0c0e14"))
    s = view.settings()
    s.setAttribute(QWebEngineSettings.WebAttribute.PlaybackRequiresUserGesture, False)
    s.setAttribute(QWebEngineSettings.WebAttribute.FullScreenSupportEnabled, True)
    s.setAttribute(QWebEngineSettings.WebAttribute.WebGLEnabled, True)
    s.setAttribute(QWebEngineSettings.WebAttribute.Accelerated2dCanvasEnabled, True)
    view.load(QUrl(url))

    if fullscreen:
        view.showFullScreen()
    else:
        view.showMaximized()

    return app.exec()


def main() -> int:
    ap = argparse.ArgumentParser(description="Couch DE Native Desktop Shell Host")
    ap.add_argument("url", help="Local Couch DE backend URL")
    ap.add_argument("--title", default="Couch DE")
    ap.add_argument("--backend", default="auto", choices=("auto", "webkitgtk", "qtwebengine"))
    ap.add_argument("--windowed", action="store_true")
    args = ap.parse_args()

    fullscreen = not args.windowed
    if args.backend in ("auto", "webkitgtk"):
        rc = run_webkitgtk(args.url, args.title, fullscreen)
        if rc != 42:
            return rc
    if args.backend in ("auto", "qtwebengine"):
        rc = run_qtwebengine(args.url, args.title, fullscreen)
        if rc != 42:
            return rc
    return 42


if __name__ == "__main__":
    sys.exit(main())
