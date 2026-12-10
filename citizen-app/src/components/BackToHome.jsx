import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import "./BackToHome.css";

function BackToHome() {
    const { t } = useTranslation();

    return (
        <Link className="back-to-home" to="/">
            <ArrowLeft className="back-to-home-icon" size={16} aria-hidden="true" />
            <span>{t("common.backToHome")}</span>
        </Link>
    );
}

export default BackToHome;
