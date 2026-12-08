import {
  useEffect,
  useRef,
  useState,
} from "react";
import { Outlet } from "react-router-dom";
import { ComplaintDraftContext } from "./complaintDraftContext";

const EMPTY_DRAFT = {
  description: "",
  location: "",
  selectedLocation: null,
  photo: null,
  photoPreview: "",
  aiPrediction: null,
};

export function ComplaintDraftProvider() {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const photoPreviewRef = useRef("");

  useEffect(
    () => () => {
      if (photoPreviewRef.current) {
        URL.revokeObjectURL(photoPreviewRef.current);
      }
    },
    []
  );

  function updateDraft(updates) {
    setDraft((currentDraft) => ({ ...currentDraft, ...updates }));
  }

  function setDraftPhoto(photo) {
    const previousPreview = photoPreviewRef.current;
    const nextPreview = photo ? URL.createObjectURL(photo) : "";

    photoPreviewRef.current = nextPreview;
    if (previousPreview) {
      URL.revokeObjectURL(previousPreview);
    }

    setDraft((currentDraft) => ({
      ...currentDraft,
      photo,
      photoPreview: nextPreview,
      aiPrediction: null,
    }));
  }

  return (
    <ComplaintDraftContext.Provider
      value={{ draft, updateDraft, setDraftPhoto }}
    >
      <Outlet />
    </ComplaintDraftContext.Provider>
  );
}
