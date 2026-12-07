#!/usr/bin/env bash
# Couch DE v0.6.0 — Native Linux Desktop Environment Installer
# Installs Couch DE as a real login-screen Wayland & X11 Desktop Environment
# (SDDM / GDM / LightDM / Greetd) alongside your existing desktop (KDE/GNOME).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_ROOT="/opt/couch-de"
SESSION_BIN="/usr/local/bin/couch-de-session"
WAYLAND_DESKTOP="/usr/share/wayland-sessions/couch-de.desktop"
X11_DESKTOP="/usr/share/xsessions/couch-de-x11.desktop"
PORTAL_CONF="/usr/share/xdg-desktop-portal/couch-de-portals.conf"
SDDM_AUTOLOGIN_CONF="/etc/sddm.conf.d/50-couch-de.conf"

UNINSTALL=0
SKIP_DEPS=0
AUTOLOGIN_USER=""

for arg in "$@"; do
  case "$arg" in
    --uninstall) UNINSTALL=1 ;;
    --skip-deps) SKIP_DEPS=1 ;;
    --autologin=*) AUTOLOGIN_USER="${arg#*=}" ;;
    --help|-h)
      echo "Usage: sudo ./install-de.sh [--skip-deps] [--autologin=<username>] [--uninstall]"
      exit 0
      ;;
  esac
done

# Elevate via pkexec or sudo when run by normal user
if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  if command -v pkexec >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    exec pkexec "$0" "$@"
  elif command -v sudo >/dev/null 2>&1; then
    exec sudo "$0" "$@"
  else
    echo "Please run this installer as root (e.g. sudo ./install-de.sh)." >&2
    exit 1
  fi
fi

if [[ "$UNINSTALL" -eq 1 ]]; then
  echo "Removing Couch DE native Linux desktop session..."
  rm -rf "$INSTALL_ROOT"
  rm -f "$SESSION_BIN" "$WAYLAND_DESKTOP" "$X11_DESKTOP" "$PORTAL_CONF" "$SDDM_AUTOLOGIN_CONF"
  echo "Couch DE removed cleanly. Your previous desktop environments (KDE/GNOME) remain intact."
  exit 0
fi

install_packages() {
  echo "[1/4] Installing native Wayland compositor & desktop dependencies..."
  if command -v dnf >/dev/null 2>&1; then
    dnf install -y --skip-unavailable \
      labwc wlr-randr brightnessctl udiskie ydotool \
      xdg-desktop-portal xdg-desktop-portal-gtk xdg-desktop-portal-wlr \
      pipewire wireplumber pipewire-pulseaudio NetworkManager bluez \
      power-profiles-daemon python3-gobject webkit2gtk4.1 openbox || true
  elif command -v pacman >/dev/null 2>&1; then
    pacman -Sy --needed --noconfirm \
      labwc wlr-randr brightnessctl udiskie ydotool \
      xdg-desktop-portal xdg-desktop-portal-gtk xdg-desktop-portal-wlr \
      pipewire wireplumber pipewire-pulse networkmanager bluez bluez-utils \
      power-profiles-daemon python-gobject webkit2gtk-4.1 openbox || true
  elif command -v apt-get >/dev/null 2>&1; then
    apt-get update -y || true
    apt-get install -y \
      labwc wlr-randr brightnessctl udiskie ydotool \
      xdg-desktop-portal xdg-desktop-portal-gtk xdg-desktop-portal-wlr \
      pipewire wireplumber network-manager bluez power-profiles-daemon \
      python3-gi gir1.2-webkit2-4.1 openbox || true
  elif command -v zypper >/dev/null 2>&1; then
    zypper --non-interactive install --no-recommends \
      labwc wlr-randr brightnessctl udiskie ydotool \
      xdg-desktop-portal xdg-desktop-portal-gtk xdg-desktop-portal-wlr \
      pipewire wireplumber NetworkManager bluez power-profiles-daemon \
      python3-gobject typelib-1_0-WebKit2-4_1 openbox || true
  else
    echo "Notice: Unrecognized package manager; skipping automatic package install."
    echo "Please ensure 'labwc' (or 'gamescope'/'openbox'), 'wlr-randr', 'pipewire', and 'xdg-desktop-portal-gtk' are installed."
  fi
}

if [[ "$SKIP_DEPS" -eq 0 ]]; then
  install_packages
fi

echo "[2/4] Copying Couch DE runtime into $INSTALL_ROOT..."
mkdir -p "$INSTALL_ROOT/js" "$INSTALL_ROOT/session"
for f in launcher.py index.html styles.css icon.svg SETUP.txt; do
  if [[ -f "$HERE/$f" ]]; then
    cp -f "$HERE/$f" "$INSTALL_ROOT/$f"
  fi
done
cp -f "$HERE"/js/*.js "$INSTALL_ROOT/js/"
cp -f "$HERE"/session/* "$INSTALL_ROOT/session/"
chmod 755 "$INSTALL_ROOT/launcher.py" "$INSTALL_ROOT/session/couch-de-session" "$INSTALL_ROOT/session/couch-de-shell.py"

echo "[3/4] Registering Wayland, X11, and XDG Portal desktop sessions..."
ln -sf "$INSTALL_ROOT/session/couch-de-session" "$SESSION_BIN"
mkdir -p /usr/share/wayland-sessions /usr/share/xsessions /usr/share/xdg-desktop-portal
cp -f "$INSTALL_ROOT/session/couch-de.desktop" "$WAYLAND_DESKTOP"
cp -f "$INSTALL_ROOT/session/couch-de-x11.desktop" "$X11_DESKTOP"
cp -f "$INSTALL_ROOT/session/couch-de-portals.conf" "$PORTAL_CONF"
chmod 644 "$WAYLAND_DESKTOP" "$X11_DESKTOP" "$PORTAL_CONF"

if [[ -n "$AUTOLOGIN_USER" ]] && [[ -d /etc/sddm.conf.d || -f /etc/sddm.conf ]]; then
  echo "[4/4] Configuring SDDM auto-login into Couch DE for user '$AUTOLOGIN_USER'..."
  mkdir -p /etc/sddm.conf.d
  cat > "$SDDM_AUTOLOGIN_CONF" <<EOF
[Autologin]
User=$AUTOLOGIN_USER
Session=couch-de.desktop
Relogin=false
EOF
  chmod 644 "$SDDM_AUTOLOGIN_CONF"
else
  echo "[4/4] Desktop session registration complete."
fi

echo ""
echo "Couch DE v0.6.0 is now installed as a Native Linux Desktop Environment!"
echo "Log out and choose 'Couch DE (Wayland)' on your SDDM/GDM/LightDM login screen."
echo "You can switch back to KDE Plasma or GNOME anytime from Power & Session -> Switch Desktop."
