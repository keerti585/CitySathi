
import { useNavigate } from "react-router-dom";
import { GoogleLogin } from "@react-oauth/google";

const API_URL = "http://127.0.0.1:8000";

function GoogleAuthButton({ onError, variant = "standard" }) {
    const navigate = useNavigate();
    const isIcon = variant === "icon";

    async function handleGoogleSuccess(googleResponse) {
        try {
            const credential = googleResponse.credential;

            if (!credential) {
                throw new Error("Google did not return an ID token.");
            }

            const response = await fetch(`${API_URL}/auth/google`, {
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

    return (
        <div className={`google-auth-button ${isIcon ? "google-icon-only" : "google-standard"}`}>
            <GoogleLogin
                onSuccess={handleGoogleSuccess}
                onError={() =>
                    onError?.("Google sign-in failed. Please try again.")
                }
                type={isIcon ? "icon" : "standard"}
                theme="outline"
                size={isIcon ? "medium" : "large"}
                text="continue_with"
                shape={isIcon ? "circle" : "pill"}
                {...(!isIcon && { width: "300" })}
            />
        </div>
    );
}

export default GoogleAuthButton;
