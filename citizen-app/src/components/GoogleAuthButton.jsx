
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useGoogleOAuth } from "@react-oauth/google";
import { buildApiUrl } from "../config/api";

let initializedClientId = null;
let activeGoogleAuthHandlers = null;

function GoogleAuthButton({ onError, variant = "standard" }) {
    const navigate = useNavigate();
    const isIcon = variant === "icon";
    const { clientId, scriptLoadedSuccessfully } = useGoogleOAuth();
    const buttonRef = useRef(null);
    const handlersRef = useRef({ onSuccess: null, onError });

    async function handleGoogleSuccess(googleResponse) {
        try {
            const credential = googleResponse.credential;

            if (!credential) {
                throw new Error("Google did not return an ID token.");
            }

            const response = await fetch(buildApiUrl("/auth/google"), {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ credential }),
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.detail || "Google login failed.");
            }

            localStorage.setItem("access_token", data.access_token);
            localStorage.setItem("token", data.access_token);
            localStorage.setItem("user", JSON.stringify(data.user));

            navigate("/dashboard", { replace: true });

        } catch (error) {
            onError?.(
                error.message === "Failed to fetch"
                    ? "Unable to connect to server. Please try again."
                    : error.message
            );
        }
    }

    useEffect(() => {
        handlersRef.current = {
            onSuccess: handleGoogleSuccess,
            onError,
        };
    });

    useEffect(() => {
        const buttonElement = buttonRef.current;
        if (!scriptLoadedSuccessfully || !clientId || !buttonElement) {
            return undefined;
        }

        const googleIdentity = window.google?.accounts?.id;

        if (!googleIdentity) {
            handlersRef.current.onError?.(
                "Google sign-in failed. Please try again."
            );
            return undefined;
        }

        if (initializedClientId && initializedClientId !== clientId) {
            handlersRef.current.onError?.(
                "Google sign-in is configured for a different client."
            );
            return undefined;
        }

        activeGoogleAuthHandlers = handlersRef;

        if (!initializedClientId) {
            googleIdentity.initialize({
                client_id: clientId,
                callback: (googleResponse) => {
                    const handlers = activeGoogleAuthHandlers?.current;

                    if (!handlers) return;

                    if (!googleResponse?.credential) {
                        handlers.onError?.(
                            "Google sign-in failed. Please try again."
                        );
                        return;
                    }

                    handlers.onSuccess({
                        credential: googleResponse.credential,
                        clientId:
                            googleResponse.clientId ??
                            googleResponse.client_id,
                        select_by: googleResponse.select_by,
                    });
                },
            });
            initializedClientId = clientId;
        }

        buttonElement.replaceChildren();
        googleIdentity.renderButton(buttonElement, {
            type: isIcon ? "icon" : "standard",
            theme: "outline",
            size: isIcon ? "medium" : "large",
            text: "continue_with",
            shape: isIcon ? "circle" : "pill",
            ...(!isIcon && { width: "300" }),
        });

        return () => {
            if (activeGoogleAuthHandlers === handlersRef) {
                activeGoogleAuthHandlers = null;
            }
            buttonElement.replaceChildren();
        };
    }, [clientId, isIcon, scriptLoadedSuccessfully]);

    return (
        <div className={`google-auth-button ${isIcon ? "google-icon-only" : "google-standard"}`}>
            <div
                ref={buttonRef}
                style={{ height: isIcon ? 32 : 40 }}
            />
        </div>
    );
}

export default GoogleAuthButton;
