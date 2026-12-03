"""Owner-only filesystem ACL helpers (POSIX mode bits / Windows protected DACL).

Kept free of ``data_dir`` and ``sidecar_token`` so those modules can share this
seam without a cyclic import.
"""

from __future__ import annotations

import os
import platform
import stat
from pathlib import Path


def _set_protected_dacl(path: Path | None, is_dir: bool, handle: int | None = None) -> bool:
    """Windows: replace the whole DACL in one call, with one ACE for this user and nothing inherited.

    One ``SetNamedSecurityInfoW`` with ``PROTECTED_DACL_SECURITY_INFORMATION``: the object goes
    from its old ACL straight to the final one, so there is no step that is more open than the
    end state (a reset-then-grant sequence hands back the parent's inherited ACL in between, and
    a failed grant would leave it). Foreign explicit ACEs go with the old DACL. A directory's ACE
    is inherited by what is written inside it.

    With ``handle`` (an open file, opened with ``WRITE_DAC``) the ACL is set on that object with
    ``SetSecurityInfo``: no name is resolved, so a junction swapped in after a check cannot
    redirect it. Without it the ACL is set by ``path`` (a directory is only ever set by name).
    """
    import ctypes
    import ctypes.wintypes
    wintypes = ctypes.wintypes

    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi32.GetTokenInformation.argtypes = [
        wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD),
    ]
    advapi32.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
        wintypes.LPCWSTR, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p,
    ]
    advapi32.GetSecurityDescriptorDacl.argtypes = [
        ctypes.c_void_p, ctypes.POINTER(wintypes.BOOL), ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(wintypes.BOOL),
    ]
    advapi32.SetNamedSecurityInfoW.argtypes = [
        wintypes.LPWSTR, ctypes.c_int, wintypes.DWORD, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
    ]
    advapi32.SetNamedSecurityInfoW.restype = wintypes.DWORD
    advapi32.SetSecurityInfo.argtypes = [
        wintypes.HANDLE, ctypes.c_int, wintypes.DWORD, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
    ]
    advapi32.SetSecurityInfo.restype = wintypes.DWORD

    token = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), 0x0008, ctypes.byref(token)):  # TOKEN_QUERY
        return False
    sid_text = ctypes.c_void_p()
    descriptor = ctypes.c_void_p()
    try:
        needed = wintypes.DWORD()
        advapi32.GetTokenInformation(token, 1, None, 0, ctypes.byref(needed))  # TokenUser: ask for the size
        buffer = ctypes.create_string_buffer(needed.value)
        if not advapi32.GetTokenInformation(token, 1, buffer, needed, ctypes.byref(needed)):
            return False
        user_sid = ctypes.c_void_p.from_buffer(buffer).value  # TOKEN_USER starts with the SID pointer
        if not advapi32.ConvertSidToStringSidW(user_sid, ctypes.byref(sid_text)):
            return False
        inherit = "OICI" if is_dir else ""
        sddl = f"D:P(A;{inherit};FA;;;{ctypes.wstring_at(sid_text.value)})"
        if not advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, ctypes.byref(descriptor), None):
            return False
        present, defaulted, dacl = wintypes.BOOL(), wintypes.BOOL(), ctypes.c_void_p()
        if not advapi32.GetSecurityDescriptorDacl(descriptor, ctypes.byref(present), ctypes.byref(dacl), ctypes.byref(defaulted)):
            return False
        # SE_FILE_OBJECT; DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION
        info = 0x00000004 | 0x80000000
        if handle is not None:
            return advapi32.SetSecurityInfo(handle, 1, info, None, None, dacl, None) == 0
        return advapi32.SetNamedSecurityInfoW(str(path), 1, info, None, None, dacl, None) == 0
    finally:
        if descriptor.value:
            kernel32.LocalFree(descriptor)
        if sid_text.value:
            kernel32.LocalFree(sid_text)
        kernel32.CloseHandle(token)


def restrict_to_current_user(path: Path) -> bool:
    """Strip access for anyone but the current account; True only when that is known to have worked.

    Not a hard guarantee (a local admin can always override ACLs/chmod —
    that is true of any secret-on-disk scheme, including this app's own
    FileSecrets store), but it raises the bar past "any process that can
    open a file this user's shell can also open." Callers that must not
    leave a secret exposed (a token file) check the result.
    """
    if platform.system() == "Windows":
        try:
            return _set_protected_dacl(path, path.is_dir())
        except (OSError, ValueError, AttributeError):
            return False
    try:
        os.chmod(path, 0o700 if path.is_dir() else 0o600)
    except OSError:
        return False
    return True


def restrict_fd_to_current_user(fd: int) -> bool:
    """Owner-only access for an open file, set through its descriptor (no name is re-resolved).

    Windows: the protected DACL goes on the handle behind ``fd``, which must have been opened with
    ``WRITE_DAC``. POSIX: ``fchmod`` 0600. True only when it is known to have worked.
    """
    if platform.system() == "Windows":
        try:
            import msvcrt

            return _set_protected_dacl(None, False, msvcrt.get_osfhandle(fd))
        except (OSError, ValueError, AttributeError, ImportError):
            return False
    try:
        os.fchmod(fd, stat.S_IRUSR | stat.S_IWUSR)
    except OSError:
        return False
    return True
