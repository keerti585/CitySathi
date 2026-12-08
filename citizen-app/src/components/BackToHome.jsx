import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import "./BackToHome.css";

function BackToHome() {
    return (
        <Link className="back-to-home" to="/">
            <ArrowLeft className="back-to-home-icon" size={16} aria-hidden="true" />
            <span>Back to Home</span>
        </Link>
    );
}

export default BackToHome;
