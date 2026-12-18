"""Key presses of a person on the private kwin_wayland of a --hidden run.

KWin gives an input emulation socket (libei) to a caller of
org.kde.KWin.EIS.RemoteDesktop.connectToEIS on its session bus. The keys go
to the window with the keyboard focus, as keys of a real keyboard do. Needs
libei.so.1 and python3-gi (Gio passes the socket over D-Bus).
"""

import ctypes
import select
import time

# linux/input-event-codes.h
KEY_2 = 3
KEY_3 = 4
KEY_LEFTCTRL = 29
KEY_LEFTALT = 56
KEY_PAGEDOWN = 109

# libei.h: enum ei_event_type and enum ei_device_capability.
EI_EVENT_DISCONNECT = 2
EI_EVENT_SEAT_ADDED = 3
EI_EVENT_DEVICE_ADDED = 5
EI_EVENT_DEVICE_RESUMED = 8
EI_DEVICE_CAP_KEYBOARD = 1 << 2
# The six device capability bits of libei, POINTER to BUTTON. KWin 6.5
# offers a keyboard device for them.
EIS_CAPABILITIES = 0x3F
CONNECT_TIMEOUT_S = 5


class EisUnavailable(Exception):
    """This host cannot emulate keys on the private KWin."""


def eis_socket(bus_address):
    """The bus connection and a connected EIS socket of the KWin on
    bus_address. KWin ends the EIS context when the bus connection closes."""
    try:
        import gi
        gi.require_version("Gio", "2.0")
        from gi.repository import Gio, GLib
    except (ImportError, ValueError) as error:
        raise EisUnavailable("python3-gi is missing: %s" % error)
    bus = Gio.DBusConnection.new_for_address_sync(
        bus_address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
        Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)
    reply, fds = bus.call_with_unix_fd_list_sync(
        "org.kde.KWin", "/org/kde/KWin/EIS/RemoteDesktop",
        "org.kde.KWin.EIS.RemoteDesktop", "connectToEIS",
        GLib.Variant("(i)", (EIS_CAPABILITIES,)), GLib.VariantType("(hi)"),
        Gio.DBusCallFlags.NONE, -1, None, None)
    handle, _cookie = reply.unpack()
    return bus, fds.get(handle)


def load_libei():
    try:
        lib = ctypes.CDLL("libei.so.1")
    except OSError as error:
        raise EisUnavailable("libei.so.1 is missing: %s" % error)
    for name in ("ei_new_sender", "ei_get_event", "ei_event_get_seat",
                 "ei_event_get_device", "ei_device_ref"):
        getattr(lib, name).restype = ctypes.c_void_p
    lib.ei_now.restype = ctypes.c_uint64
    return lib


class EisKeyboard:
    """One emulated keyboard on the KWin of bus_address."""

    def __init__(self, bus_address):
        self.lib = load_libei()
        self.ei = ctypes.c_void_p(self.lib.ei_new_sender(None))
        self.keyboard = None
        self.sequence = 0
        self.lib.ei_configure_name(self.ei, b"antidetect-verify")
        self.bus, socket = eis_socket(bus_address)
        # The context owns the socket from here on.
        if self.lib.ei_setup_backend_fd(self.ei, socket):
            raise EisUnavailable("libei refused the KWin EIS socket")
        self.wait_keyboard()

    def dispatch(self, timeout):
        select.select([self.lib.ei_get_fd(self.ei)], [], [], timeout)
        self.lib.ei_dispatch(self.ei)

    def wait_keyboard(self):
        deadline = time.time() + CONNECT_TIMEOUT_S
        resumed = False
        while not resumed and time.time() < deadline:
            self.dispatch(0.1)
            while True:
                event = ctypes.c_void_p(self.lib.ei_get_event(self.ei))
                if not event.value:
                    break
                kind = self.lib.ei_event_get_type(event)
                if kind == EI_EVENT_DISCONNECT:
                    self.lib.ei_event_unref(event)
                    raise EisUnavailable("KWin closed the EIS connection")
                if kind == EI_EVENT_SEAT_ADDED:
                    seat = ctypes.c_void_p(self.lib.ei_event_get_seat(event))
                    self.lib.ei_seat_bind_capabilities(
                        seat, ctypes.c_int(EI_DEVICE_CAP_KEYBOARD),
                        ctypes.c_void_p(None))
                elif kind == EI_EVENT_DEVICE_ADDED and not self.keyboard:
                    device = ctypes.c_void_p(
                        self.lib.ei_event_get_device(event))
                    if self.lib.ei_device_has_capability(
                            device, ctypes.c_int(EI_DEVICE_CAP_KEYBOARD)):
                        self.keyboard = ctypes.c_void_p(
                            self.lib.ei_device_ref(device))
                elif kind == EI_EVENT_DEVICE_RESUMED and self.keyboard:
                    resumed = True
                self.lib.ei_event_unref(event)
        if not resumed:
            raise EisUnavailable("KWin gave no keyboard device in %d s" %
                                 CONNECT_TIMEOUT_S)

    def key(self, code, down):
        self.lib.ei_device_keyboard_key(self.keyboard, ctypes.c_uint32(code),
                                        ctypes.c_bool(down))
        self.lib.ei_device_frame(self.keyboard,
                                 ctypes.c_uint64(self.lib.ei_now(self.ei)))

    def chord(self, codes):
        """Presses codes in order and releases them in reverse order."""
        self.sequence += 1
        self.lib.ei_device_start_emulating(self.keyboard,
                                           ctypes.c_uint32(self.sequence))
        for code in codes:
            self.key(code, True)
        for code in reversed(codes):
            self.key(code, False)
        self.lib.ei_device_stop_emulating(self.keyboard)
        self.dispatch(0.05)

    def close(self):
        if self.keyboard:
            self.lib.ei_device_unref(self.keyboard)
            self.keyboard = None
        if self.ei:
            self.lib.ei_unref(self.ei)
            self.ei = None
