"use client";

import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { updateProfile, removeAvatar } from "@/app/actions/profile";
import ImageUploader from "@/components/ui/ImageUploader";

export default function ProfileForm({
  profile,
  role,
}: {
  role?: string | null;
  profile: {
    full_name: string | null;
    phone: string | null;
    avatar_url: string | null;
  };
}) {
  const { language, t } = useLanguage();
  const isArabic = language === "ar";


  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [message, setMessage] =
    useState<string | null>(null);
  const [error, setError] =
    useState<string | null>(null);

  const [avatarUrl, setAvatarUrl] =
    useState(profile.avatar_url);


  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>
  ) {

    event.preventDefault();

    setIsSaving(true);
    setMessage(null);
    setError(null);


    const formData =
      new FormData(event.currentTarget);

    formData.set(
      "avatar_url",
      avatarUrl ?? ""
    );


    try {

      await updateProfile(formData);

      setMessage(t.profile.profileUpdated);

    } catch {

      setError(t.profile.profileError);

    } finally {

      setIsSaving(false);

    }

  }



  const inputClass =
    "w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#124b8a]/20 focus:border-[#124b8a]/40 transition";



  return (

    <form
      onSubmit={handleSubmit}
      className="space-y-6"
      dir={isArabic ? "rtl" : "ltr"}
    >


      {role === "teacher" && (
        <div className="flex items-center gap-4">
          <div aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#124b8a]/10 text-xl font-bold text-[#124b8a]">
            {avatarUrl ? (
              <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              (profile.full_name?.trim().charAt(0) || "?").toUpperCase()
            )}
          </div>
          <div className="flex flex-col items-start gap-2">
          <ImageUploader
            value={avatarUrl}
            onChange={setAvatarUrl}
            folder="profiles"
            deleteOldImage
            hidePreview
            label={isArabic ? "رفع صورة" : "Upload image"}
            uploadingLabel={isArabic ? "جارٍ الرفع..." : "Uploading..."}
          />
          {avatarUrl && (
            <button
              type="button"
              onClick={async () => {
                if (!confirm(isArabic ? "هل تريد حذف الصورة؟" : "Delete image?")) {
                  return;
                }

                try {
                  setIsRemoving(true);
                  await removeAvatar();
                  setAvatarUrl(null);
                } catch {
                  setError(t.profile.profileError);
                } finally {
                  setIsRemoving(false);
                }
              }}
              disabled={isSaving || isRemoving}
              className="text-sm font-bold text-red-600 hover:underline disabled:opacity-50"
            >
              {isRemoving
                ? (isArabic ? "جارٍ الحذف..." : "Deleting...")
                : (isArabic ? "حذف الصورة" : "Remove image")}
            </button>
          )}
          </div>
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-5">


        <div>

          <label htmlFor="profile-name" className="block text-sm font-bold text-slate-700 mb-2">
            {isArabic ? "الاسم الكامل" : "Full name"}
          </label>


          <input
            id="profile-name"
            name="full_name"
            defaultValue={
              profile.full_name ?? ""
            }
            placeholder={t.profile.enterName}
            disabled={isSaving}
            className={inputClass}
          />

        </div>




        <div>

          <label htmlFor="profile-phone" className="block text-sm font-bold text-slate-700 mb-2">
            {isArabic ? "رقم الهاتف" : "Phone number"}
          </label>


          <input
            id="profile-phone"
            name="phone"
            type="tel"
            defaultValue={
              profile.phone ?? ""
            }
            placeholder="07xxxxxxxx"
            disabled={isSaving}
            className={inputClass}
          />

        </div>


      </div>




      {message && (

        <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-700 px-5 py-3 text-sm font-bold">

          {message}

        </div>

      )}




      {error && (

        <div role="alert" className="rounded-xl bg-red-50 border border-red-100 text-red-600 px-5 py-3 text-sm font-bold">

          {error}

        </div>

      )}




      <div className="flex justify-end">


        <button
          type="submit"
          disabled={isSaving}
          className="
          bg-[#124b8a]
          hover:bg-[#0d3b6e]
          text-white
          px-8
          py-3
          rounded-xl
          font-bold
          transition
          shadow-sm
          disabled:opacity-60
          "
        >

          {isSaving
            ? t.profile.savingChanges
            : t.profile.saveChanges}

        </button>


      </div>


    </form>

  );

}
