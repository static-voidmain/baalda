// SPDX-License-Identifier: Apache-2.0
import AuthenticationServices
import Tauri
import UIKit

/// Baalda account sign-in uses the server's one-time code. The sheet only
/// receives a completion signal from the app's validated loopback listener.
final class BaaldaSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    struct Request: Decodable {
        let url: URL
        let scheme: String
        let timeout: TimeInterval
    }

    private weak var window: UIWindow?
    private var session: ASWebAuthenticationSession?

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window ?? ASPresentationAnchor()
    }

    func start(_ request: Request, window: UIWindow, invoke: Invoke) {
        guard session == nil else { invoke.reject("Sign-in is already open"); return }
        guard request.url.scheme == "https", request.url.host != nil,
              request.url.user == nil, request.url.password == nil else {
            invoke.reject("Invalid sign-in URL")
            return
        }
        self.window = window
        let auth = ASWebAuthenticationSession(url: request.url, callbackURLScheme: request.scheme) {
            [weak self] callback, error in
            guard let self = self, self.session != nil else { return }
            self.session = nil
            if callback?.scheme == request.scheme && callback?.host == "complete" {
                invoke.resolve(["completed": true])
            } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                invoke.reject("Sign-in failed: access_denied")
            } else {
                invoke.reject("Could not complete sign-in")
            }
        }
        auth.presentationContextProvider = self
        session = auth
        guard auth.start() else {
            session = nil
            invoke.reject("Cannot open sign-in")
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + request.timeout) { [weak self, weak auth] in
            guard let self = self, let auth = auth, self.session === auth else { return }
            self.session = nil
            auth.cancel()
            invoke.reject("Sign-in timed out")
        }
    }
}
