
import "./Auth.css";

function Login() {
    return (
        <div className="auth-page">
            <div className="auth-card">
                <h1>Login</h1>
                <p>Welcome back to CivicConnect</p>

                <form>
                    <input
                        type="email"
                        placeholder="Email"
                        required
                    />

                    <input
                        type="password"
                        placeholder="Password"
                        required
                    />

                    <button type="submit">Login</button>
                </form>

                <p className="auth-link">
                    Don't have an account? <a href="/register">Register</a>
                </p>
            </div>
        </div>
    );
}

export default Login;

