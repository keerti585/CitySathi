import sys
from pathlib import Path

from dotenv import dotenv_values, set_key
from google_auth_oauthlib.flow import InstalledAppFlow

ENV_FILE = Path(__file__).resolve().with_name(".env")
SCOPES = ["https://www.googleapis.com/auth/gmail.send"]


def main() -> int:
    if not ENV_FILE.is_file():
        print("Error: backend .env file was not found.", file=sys.stderr)
        return 1

    env_values = dotenv_values(ENV_FILE)
    client_id = env_values.get("GMAIL_CLIENT_ID")
    client_secret = env_values.get("GMAIL_CLIENT_SECRET")
    if not client_id or not client_secret:
        print(
            "Error: GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET must be set in backend .env.",
            file=sys.stderr,
        )
        return 1

    client_config = {
        "installed": {
            "client_id": client_id,
            "client_secret": client_secret,
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": ["http://localhost"],
        }
    }

    try:
        flow = InstalledAppFlow.from_client_config(client_config, scopes=SCOPES)
        credentials = flow.run_local_server(
            port=0,
            access_type="offline",
            prompt="consent",
            open_browser=True,
        )
        refresh_token = credentials.refresh_token
        if not refresh_token:
            print(
                "Error: Google did not return a refresh token. Re-run consent and try again.",
                file=sys.stderr,
            )
            return 1

        set_key(str(ENV_FILE), "GMAIL_REFRESH_TOKEN", refresh_token)
    except Exception as error:
        print(
            "Error: Gmail OAuth token generation failed "
            f"({type(error).__name__}).",
            file=sys.stderr,
        )
        return 1

    print("Gmail refresh token saved to backend .env.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
