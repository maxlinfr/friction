import UIKit
import WebKit
import ObjectiveC

/// Removes the "^ v Done" strip WKWebView shows above the keyboard for web text fields.
///
/// WARNING: there is no public API for this (checked: no WKWebView/UITextInput setting exists that
/// removes a web view's input accessory bar). This relies on a PRIVATE class name (the WKWebView
/// subview whose class name starts with "WKContent") and on swapping that view's class at runtime.
/// It could break in a future iOS release (it then silently does nothing), and it MUST be reviewed
/// before any App Store submission.
enum KeyboardAccessory {
    private static var subclasses: [String: AnyClass] = [:]
    private static let prefix = "FrictionNoAccessory_"

    /// Idempotent and defensive: on any problem it logs and leaves the web view untouched.
    static func hide(in webView: WKWebView) {
        guard let content = findContentView(in: webView) else {
            NSLog("[Friction] KeyboardAccessory: no WKContent view found; leaving the accessory bar alone")
            return
        }
        let original: AnyClass = type(of: content)
        let name = NSStringFromClass(original)
        if name.hasPrefix(prefix) { return }   // already swapped
        guard let swapped = subclass(of: original, named: name) else {
            NSLog("[Friction] KeyboardAccessory: could not build subclass of %@", name)
            return
        }
        object_setClass(content, swapped)
    }

    private static func subclass(of original: AnyClass, named name: String) -> AnyClass? {
        if let cached = subclasses[name] { return cached }
        guard let cls = objc_allocateClassPair(original, prefix + name, 0) else { return nil }
        let block: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
        let imp = imp_implementationWithBlock(block)
        guard class_addMethod(cls, NSSelectorFromString("inputAccessoryView"), imp, "@@:") else {
            objc_disposeClassPair(cls)
            return nil
        }
        objc_registerClassPair(cls)
        subclasses[name] = cls
        return cls
    }

    private static func findContentView(in webView: WKWebView) -> UIView? {
        webView.scrollView.subviews.first { NSStringFromClass(type(of: $0)).hasPrefix("WKContent") }
    }
}
