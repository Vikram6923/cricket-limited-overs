import UIKit
import WebKit

/// The game's pages in a web view, all from the app's own files, as in the Android app (android/). The game is in
/// webui/ and rust/, not here.
@main
final class App: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: session.role)
        c.delegateClass = Scene.self
        return c
    }
}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: scene)
        w.rootViewController = Pages()
        w.makeKeyAndVisible()
        window = w
    }
}

/// The one screen: the web view, clear of the camera and the bars.
final class Pages: UIViewController, WKNavigationDelegate, WKUIDelegate {
    /// What a person has saved belongs to this address (the browser's storage is kept by it), so it must never change.
    static let start = URL(string: "\(Site.scheme)://app/")!
    private static let soon: TimeInterval = 30      // pages that die again within this are not opened by themselves

    private var web: WKWebView!
    private var died = Date.distantPast

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let ground = UIColor(named: "Ground")
        view.backgroundColor = ground
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(Site(), forURLScheme: Site.scheme)
        c.mediaTypesRequiringUserActionForPlayback = []
        c.allowsInlineMediaPlayback = true
        web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = ground
        web.scrollView.backgroundColor = ground
        web.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
        web.isInspectable = true
        #endif
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])
        web.load(URLRequest(url: Self.start))
    }

    // MARK: the pages

    /// Nothing but a tapped link leads out of the game: the credits and the privacy contact open in the browser or mail app.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let s = action.request.url?.scheme
        if action.navigationType == .linkActivated, let url = action.request.url, ["https", "http", "mailto"].contains(s) {
            UIApplication.shared.open(url)
        }
        decisionHandler(s == Site.scheme || s == "about" || s == "blob" ? .allow : .cancel)
    }

    /// iOS ended the pages' process (memory, or a crash). A match goes on from its answers.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let again = Date().timeIntervalSince(died) < Self.soon
        died = Date()
        if !again {
            web.load(URLRequest(url: Self.start))
            return
        }
        let a = UIAlertController(title: nil, message: "The game stopped, perhaps because the phone ran out of memory. "
                                  + "What you saved is kept.", preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Open it again", style: .default) { _ in self.web.load(URLRequest(url: Self.start)) })
        present(a, animated: true)
    }

    #if DEBUG
    /// For .github/workflows/ios.yml, started with "-check": the engine answers, plays, and says so on the console.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard CommandLine.arguments.contains("-check") else { return }
        let js = """
            const get = async (u, body) => {
              const r = await fetch(u, body ? {method: 'POST', body: JSON.stringify(body)} : {});
              return [r.status, await r.text()];
            };
            const a = await get('/api/pc'), b = await get('/api/status');
            const gl = document.createElement('canvas').getContext('webgl2');
            return `careers ${a[0]} ${a[1].length} status ${b[0]} webgl2 ${!!gl} storage ${!!window.indexedDB}`;
            """
        web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
            switch r {
            case .success(let v): print("CHECK ok", v)
            case .failure(let e): print("CHECK failed", e)
            }
            fflush(stdout)
        }
    }
    #endif

    // MARK: what a page asks a person (stop the match? a name for the run)

    private func ask(_ text: String, _ field: String? = nil, cancel: (() -> Void)?, ok: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        if let field { a.addTextField { $0.text = field } }
        if let cancel { a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cancel() }) }
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in ok(a?.textFields?.first?.text) })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        ask(message, cancel: nil) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        ask(message, cancel: { completionHandler(false) }) { _ in completionHandler(true) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        ask(prompt, defaultText ?? "", cancel: { completionHandler(nil) }) { completionHandler($0) }
    }
}

/// The site's files (dist/web), which are the folder "web" of the app.
final class Site: NSObject, WKURLSchemeHandler {
    static let scheme = "game"

    private static let types = [
        "html": "text/html; charset=utf-8", "css": "text/css; charset=utf-8", "js": "text/javascript; charset=utf-8",
        "json": "application/json; charset=utf-8", "wasm": "application/wasm", "png": "image/png", "jpg": "image/jpeg",
        "svg": "image/svg+xml", "ktx2": "image/ktx2", "webp": "image/webp", "mp3": "audio/mpeg", "wav": "audio/wav",
        "webmanifest": "application/manifest+json",
    ]
    private let folder = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
    private let reading = DispatchQueue(label: "files", qos: .userInitiated, attributes: .concurrent)
    private var asked = Set<ObjectIdentifier>()       // on the main thread: a request that was given up must get no answer

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task), url = task.request.url!
        asked.insert(id)
        reading.async { [folder] in
            let path = url.path.isEmpty || url.path == "/" ? "index.html" : String(url.path.dropFirst())
            let body = path.contains("..") ? nil : try? Data(contentsOf: folder.appendingPathComponent(path), options: .mappedIfSafe)
            let type = Self.types[(path as NSString).pathExtension] ?? "application/octet-stream"
            let head = HTTPURLResponse(url: url, statusCode: body == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: [
                "Content-Type": body == nil ? "text/plain" : type, "Content-Length": String(body?.count ?? 0), "Cache-Control": "no-store",
            ])!
            DispatchQueue.main.async {
                guard self.asked.remove(id) != nil else { return }
                task.didReceive(head)
                task.didReceive(body ?? Data())
                task.didFinish()
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        asked.remove(ObjectIdentifier(task))
    }
}
