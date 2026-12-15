// Input automation primitives. Every posted event checks STOP first.
// The webview decides what to click (navigate.ts); this file only moves the mouse when allowed.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub static STOP: AtomicBool = AtomicBool::new(true); // stopped until a run starts
pub static HOTKEY_OK: AtomicBool = AtomicBool::new(false);
static LAST: Mutex<Option<(f64, f64)>> = Mutex::new(None);

pub fn halt(app: &AppHandle, why: &str) {
    STOP.store(true, Ordering::SeqCst);
    let _ = app.emit("cp-stop", why.to_string());
}

#[cfg(target_os = "macos")]
mod mac {
    use core_graphics::display::CGDisplay;
    use core_graphics::event::{CGEvent, CGEventTapLocation, CGEventType, CGMouseButton};
    use std::ffi::c_void;
    use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
    use core_graphics::geometry::CGPoint;
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
        static kAXTrustedCheckOptionPrompt: *const c_void;
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventCreateScrollWheelEvent(source: *const c_void, units: u32, wheel_count: u32, wheel1: i32, ...) -> *mut c_void;
        fn CGEventPost(tap: u32, event: *mut c_void);
        fn CGEventCreateKeyboardEvent(source: *const c_void, keycode: u16, keydown: bool) -> *mut c_void;
        fn CGEventKeyboardSetUnicodeString(event: *mut c_void, len: u64, s: *const u16);
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: *const c_void);
        static kCFBooleanTrue: *const c_void;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        fn CFDictionaryCreate(allocator: *const c_void, keys: *const *const c_void, values: *const *const c_void, num: isize, kcb: *const c_void, vcb: *const c_void) -> *const c_void;
    }
    pub fn trusted() -> bool { unsafe { AXIsProcessTrusted() } }
    /// Ask macOS for Accessibility. The prompt option both shows the system dialog and
    /// registers ChartPilot in System Settings > Privacy & Security > Accessibility, so it
    /// stops being invisible there. Returns whether trust is already granted.
    pub fn prompt_trust() -> bool {
        unsafe {
            let keys = [kAXTrustedCheckOptionPrompt];
            let values = [kCFBooleanTrue];
            let opts = CFDictionaryCreate(std::ptr::null(), keys.as_ptr(), values.as_ptr(), 1,
                &kCFTypeDictionaryKeyCallBacks as *const _ as *const c_void,
                &kCFTypeDictionaryValueCallBacks as *const _ as *const c_void);
            let t = AXIsProcessTrustedWithOptions(opts);
            if !opts.is_null() { CFRelease(opts); }
            t
        }
    }
    fn src() -> Result<CGEventSource, String> { CGEventSource::new(CGEventSourceStateID::HIDSystemState).map_err(|_| "no event source".to_string()) }
    pub fn point(xn: f64, yn: f64) -> CGPoint {
        let b = CGDisplay::main().bounds();
        CGPoint::new(b.origin.x + xn * b.size.width, b.origin.y + yn * b.size.height)
    }
    pub fn cursor() -> Result<(f64, f64), String> {
        let e = CGEvent::new(src()?).map_err(|_| "no event".to_string())?;
        let p = e.location();
        Ok((p.x, p.y))
    }
    /// Cursor on the main display, normalized 0..1, top-left origin (inverse of `point`).
    pub fn cursor_norm() -> Result<[f64; 2], String> {
        let (x, y) = cursor()?;
        let b = CGDisplay::main().bounds();
        if b.size.width <= 0.0 || b.size.height <= 0.0 { return Err("no display".into()); }
        Ok([((x - b.origin.x) / b.size.width).clamp(0.0, 1.0), ((y - b.origin.y) / b.size.height).clamp(0.0, 1.0)])
    }
    pub fn post_mouse(kind: CGEventType, p: CGPoint) -> Result<(), String> {
        let e = CGEvent::new_mouse_event(src()?, kind, p, CGMouseButton::Left).map_err(|_| "mouse event failed".to_string())?;
        e.post(CGEventTapLocation::HID);
        Ok(())
    }
    /// Type unicode text into the focused field (Epic search box, etc). Presses Return at the end if `enter`.
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" { fn CGEventSetFlags(event: *mut c_void, flags: u64); }
    /// Type unicode text into the focused field (Epic search box, etc). Presses Return at the end if `enter`.
    /// Checks STOP (and the takeover guard) before every character, with a short delay so STOP can interrupt.
    pub fn post_type(app: &super::AppHandle, text: &str, enter: bool) -> Result<(), String> {
        unsafe {
            for ch in text.chars() {
                super::guard(app)?;
                let u: Vec<u16> = ch.to_string().encode_utf16().collect();
                for down in [true, false] {
                    let e = CGEventCreateKeyboardEvent(std::ptr::null(), 0, down);
                    if e.is_null() { return Err("keyboard event failed".into()); }
                    CGEventSetFlags(e, 0); // a held Cmd/Shift (e.g. from the stop hotkey) must not modify typed characters
                    CGEventKeyboardSetUnicodeString(e, u.len() as u64, u.as_ptr());
                    CGEventPost(0, e); CFRelease(e);
                }
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
            if enter {
                super::guard(app)?;
                for down in [true, false] {
                    let e = CGEventCreateKeyboardEvent(std::ptr::null(), 36 /* Return */, down);
                    if !e.is_null() { CGEventSetFlags(e, 0); CGEventPost(0, e); CFRelease(e); }
                }
            }
        }
        Ok(())
    }
    pub fn post_scroll(lines: i32) -> Result<(), String> {
        unsafe {
            let e = CGEventCreateScrollWheelEvent(std::ptr::null(), 1 /* line units */, 1, lines);
            if e.is_null() { return Err("scroll event failed".into()); }
            CGEventPost(0 /* HID tap */, e);
            CFRelease(e);
        }
        Ok(())
    }
    pub use core_graphics::event::CGEventType as T;
}

fn guard(app: &AppHandle) -> Result<(), String> {
    if STOP.load(Ordering::SeqCst) { return Err("stopped".into()); }
    #[cfg(target_os = "macos")]
    {
        if !mac::trusted() { halt(app, "accessibility"); return Err("Turn on Accessibility for ChartPilot in System Settings > Privacy & Security, then restart ChartPilot.".into()); }
        // user moved the mouse since our last action: treat as TAKEOVER
        if let (Some((lx, ly)), Ok((cx, cy))) = (*LAST.lock().unwrap(), mac::cursor()) {
            if (lx - cx).abs() > 4.0 || (ly - cy).abs() > 4.0 { halt(app, "takeover"); return Err("You moved the mouse, so ChartPilot stopped.".into()); }
        }
    }
    Ok(())
}

/// Click at normalized coordinates (0..1, top-left origin) of the main display.
#[tauri::command]
pub async fn auto_click(app: AppHandle, x: f64, y: f64) -> Result<(), String> {
    if !(0.0..=1.0).contains(&x) || !(0.0..=1.0).contains(&y) { return Err("click outside screen".into()); }
    #[cfg(target_os = "macos")]
    {
        let p = mac::point(x, y);
        let nap = || std::thread::sleep(std::time::Duration::from_millis(70));
        for k in [mac::T::MouseMoved, mac::T::LeftMouseDown] {
            guard(&app)?;
            mac::post_mouse(k, p)?;
            *LAST.lock().unwrap() = Some((p.x, p.y));
            nap();
        }
        // Once the button is down, ALWAYS release it (no guard between down and up).
        let up = mac::post_mouse(mac::T::LeftMouseUp, p);
        *LAST.lock().unwrap() = Some((p.x, p.y));
        nap();
        return up;
    }
    #[allow(unreachable_code)]
    { let _ = &app; Err("Automation is only available on macOS".into()) }
}

#[tauri::command]
pub async fn auto_scroll(app: AppHandle, lines: i32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    { guard(&app)?; return mac::post_scroll(lines.clamp(-20, 20)); }
    #[allow(unreachable_code)]
    { let _ = (&app, lines); Err("Automation is only available on macOS".into()) }
}

/// Types text into whatever field is focused (e.g. an Epic search box). Same guard as clicks: stops if you move the mouse or hit STOP.
#[tauri::command]
pub async fn auto_type(app: AppHandle, text: String, enter: bool) -> Result<(), String> {
    if text.chars().count() > 200 { return Err("text too long".into()); }
    if text.chars().any(|c| c.is_control()) { return Err("text has line breaks or control characters".into()); }
    #[cfg(target_os = "macos")]
    { guard(&app)?; return mac::post_type(&app, &text, enter); }
    #[allow(unreachable_code)]
    { let _ = (&app, text, enter); Err("Automation is only available on macOS".into()) }
}

/// Start (clears STOP, remembers cursor) or stop automation.
#[tauri::command]
pub fn auto_set(app: AppHandle, run: bool) -> Result<(), String> {
    if run {
        #[cfg(target_os = "macos")]
        { if !mac::trusted() { return Err("Turn on Accessibility for ChartPilot in System Settings > Privacy & Security, then restart ChartPilot.".into()); }
          *LAST.lock().unwrap() = mac::cursor().ok(); }
        STOP.store(false, Ordering::SeqCst);
    } else { halt(&app, "stop"); }
    Ok(())
}

/// Mouse position on the main display as [x, y], normalized 0..1, top-left origin.
#[tauri::command]
pub fn cursor_pos() -> Result<[f64; 2], String> {
    #[cfg(target_os = "macos")]
    { mac::cursor_norm() }
    #[cfg(not(target_os = "macos"))]
    { Err("cursor position is only available in the Mac app".into()) }
}

/// Trigger the macOS Accessibility prompt and register ChartPilot in the Accessibility list.
/// Returns true if trust is already granted. On non-mac there is nothing to request.
#[tauri::command]
pub fn request_accessibility() -> bool {
    #[cfg(target_os = "macos")]
    { mac::prompt_trust() }
    #[cfg(not(target_os = "macos"))]
    { false }
}

#[tauri::command]
pub fn auto_status() -> (bool, bool, bool) {
    #[cfg(target_os = "macos")]
    let t = mac::trusted();
    #[cfg(not(target_os = "macos"))]
    let t = false;
    (STOP.load(Ordering::SeqCst), HOTKEY_OK.load(Ordering::SeqCst), t)
}

/// Orange click-through vignette plus a small always-on-top TAKEOVER / STOP panel.
#[tauri::command]
pub async fn overlay(app: AppHandle, show: bool) -> Result<(), String> {
    for l in ["overlay", "control"] { if let Some(w) = app.get_webview_window(l) { let _ = w.close(); } }
    if !show { return Ok(()); }
    let m = app.primary_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let sc = m.scale_factor();
    let (w, h) = (m.size().width as f64 / sc, m.size().height as f64 / sc);
    let ov = WebviewWindowBuilder::new(&app, "overlay", WebviewUrl::App("index.html".into()))
        .transparent(true).decorations(false).always_on_top(true).focused(false).skip_taskbar(true)
        .resizable(false).shadow(false).position(0.0, 0.0).inner_size(w, h).visible_on_all_workspaces(true)
        .build().map_err(|e| e.to_string())?;
    ov.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
    WebviewWindowBuilder::new(&app, "control", WebviewUrl::App("index.html".into()))
        .decorations(false).always_on_top(true).focused(false).skip_taskbar(true).resizable(false)
        .position(w - 300.0, 40.0).inner_size(280.0, 132.0).visible_on_all_workspaces(true)
        .build().map_err(|e| e.to_string())?;
    Ok(())
}
