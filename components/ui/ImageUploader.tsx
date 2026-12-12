"use client";

import { useId, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { MAX_UPLOAD_BYTES } from "@/lib/upload-bytes";

interface Props {
  value?: string | null;
  onChange: (url: string) => void;
  folder: string;
  hidePreview?: boolean;
  label?: string;
  uploadingLabel?: string;
  deleteOldImage?: boolean;
}

export default function ImageUploader({
  value,
  onChange,
  folder,
  hidePreview = false,
  label,
  uploadingLabel,
  deleteOldImage = false,
}: Props) {
  const { language } = useLanguage();
  const isArabic = language === "ar";
  const errorId = useId();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<"size" | "type" | "upload" | null>(null);
  const messages = {
    size: isArabic ? "الحد الأقصى لحجم الصورة 5 ميغابايت." : "Images must be 5 MB or less.",
    type: isArabic ? "اختر صورة بصيغة JPEG أو PNG أو WebP." : "Choose a JPEG, PNG or WebP image.",
    upload: isArabic ? "تعذّر رفع الصورة. حاول مرة أخرى." : "The image could not be uploaded. Try again.",
  };

  async function handleUpload(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const input = e.currentTarget;
    const file = input.files?.[0];

    if (!file) return;

    input.value = "";
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("size");
      return;
    }

    setError(null);
    setUploading(true);

    try {
      const params = new URLSearchParams();
      if (deleteOldImage && value) params.set("replace", value);
      const response = await fetch(`/api/uploads/${folder}?${params}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!response.ok) {
        setError(response.status === 413 ? "size" : response.status === 415 ? "type" : "upload");
        return;
      }
      const { url } = await response.json();
      onChange(url);
    } catch {
      setError("upload");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-3">
      {value && !hidePreview && (
        <img
          src={value}
          alt=""
          className="h-32 w-32 rounded-xl object-cover border"
        />
      )}

      <label className="relative inline-flex cursor-pointer items-center rounded-xl bg-[#087a54] px-4 py-2 text-white font-bold focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-[var(--brand-ink)]">
        {uploading
          ? uploadingLabel ?? (isArabic ? "جارٍ الرفع…" : "Uploading…")
          : label ?? (isArabic ? "رفع صورة" : "Upload image")}

        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className="sr-only"
          onChange={handleUpload}
          disabled={uploading}
        />
      </label>
      <p id={errorId} aria-live="polite" className={error ? "text-sm text-[var(--brand-danger)]" : undefined}>
        {error ? messages[error] : ""}
      </p>
    </div>
  );
}
