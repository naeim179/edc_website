"use server";

import {
  revalidatePath,
} from "next/cache";

import {
  createClient,
} from "@/lib/supabase/server";

import {
  createAdminClient,
} from "@/lib/supabase/admin";


type StoredFile = {
  path: string;
  name: string;
  size: number;
  type: string;
};

type StoredAudio = StoredFile & {
  duration?: number;
};

type SubmissionContent = {
  receipt?: string;
  text: string;
  links: string[];
  files: StoredFile[];
  audio: StoredAudio[];
};


function cleanFile(
  value: unknown
): StoredFile | null {
  if (
    !value ||
    typeof value !== "object"
  ) {
    return null;
  }

  const item =
    value as Record<
      string,
      unknown
    >;

  if (
    typeof item.path !== "string" ||
    typeof item.name !== "string" ||
    typeof item.size !== "number" ||
    typeof item.type !== "string"
  ) {
    return null;
  }

  return {
    path:
      item.path,
    name:
      item.name.slice(
        0,
        180
      ),
    size:
      item.size,
    type:
      item.type.slice(
        0,
        120
      ),
  };
}


function normalizeContent(
  value: SubmissionContent,
  expectedPrefix: string
): SubmissionContent {
  const text =
    String(
      value?.text ??
        ""
    ).trim();

  if (
    text.length >
    20000
  ) {
    throw new Error(
      "Answer is too long"
    );
  }

  const links =
    Array.isArray(
      value?.links
    )
      ? value.links
          .map(
            (item) =>
              String(
                item
              ).trim()
          )
          .filter(Boolean)
          .slice(0, 5)
      : [];

  for (
    const link of links
  ) {
    let parsed: URL;

    try {
      parsed =
        new URL(link);
    } catch {
      throw new Error(
        "Invalid link"
      );
    }

    if (
      parsed.protocol !==
        "http:" &&
      parsed.protocol !==
        "https:"
    ) {
      throw new Error(
        "Invalid link"
      );
    }
  }

  const files =
    (
      Array.isArray(
        value?.files
      )
        ? value.files
        : []
    )
      .map(cleanFile)
      .filter(
        (
          item
        ): item is StoredFile =>
          Boolean(item)
      )
      .slice(0, 5);

  const audio:
    StoredAudio[] = [];

  const rawAudio =
    Array.isArray(
      value?.audio
    )
      ? value.audio
      : [];

  for (
    const item of
      rawAudio.slice(0, 1)
  ) {
    const file =
      cleanFile(
        item
      );

    if (!file) {
      continue;
    }

    const duration =
      typeof item.duration ===
      "number"
        ? Math.max(
            0,
            Math.round(
              item.duration
            )
          )
        : undefined;

    audio.push(
      duration === undefined
        ? file
        : {
            ...file,
            duration,
          }
    );
  }

  for (
    const item of [
      ...files,
      ...audio,
    ]
  ) {
    if (
      !item.path.startsWith(
        expectedPrefix
      )
    ) {
      throw new Error(
        "Invalid storage path"
      );
    }

    if (
      item.size < 0 ||
      item.size >
        26214400
    ) {
      throw new Error(
        "Invalid file size"
      );
    }
  }

  // A correlation ID lets the signed-in student confirm an interrupted write.
  // Only the database determines the owner, status and attempt number.
  const receipt = value?.receipt;
  return {
    ...(typeof receipt === "string" && /^[0-9a-f-]{36}$/i.test(receipt) ? { receipt } : {}),
    text,
    links,
    files,
    audio,
  };
}


async function getStudentAssignment(
  assignmentId: string
) {
  const supabase =
    await createClient();

  const {
    data: {
      user,
    },
  } =
    await supabase.auth.getUser();

  if (!user) {
    throw new Error(
      "Unauthorized"
    );
  }

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "student") throw new Error("Forbidden");

  const { data: assignment, error } = await supabase.from("assignments")
    .select("id, course_id")
    .eq("id", assignmentId)
    .eq("is_published", true)
    .maybeSingle();
  if (error) throw new Error("Unable to load assignment");
  if (!assignment) return null;

  return { user, assignment, admin: createAdminClient() };
}


function refresh(
  assignmentId: string
) {
  revalidatePath(
    "/assignments"
  );

  revalidatePath(
    `/assignments/${assignmentId}`
  );

  revalidatePath("/teacher/assignment-submissions");
  revalidatePath(`/teacher/assignment-submissions/${assignmentId}`);

  revalidatePath(
    "/teacher/assignments"
  );

  revalidatePath(
    "/admin/assignments"
  );
}


export async function autosaveText(assignmentId:string, revision:number, text:string, links:string[]) {
  const access = await getStudentAssignment(assignmentId);
  if (!access || !Number.isSafeInteger(revision) || revision<0) return null;
  const {user,admin,assignment} = access;
  const content = normalizeContent({text,links,files:[],audio:[]}, "");
  const {data,error} = await admin.rpc("autosave_assignment_text", {
    p_assignment:assignment.id, p_student:user.id, p_revision:revision,
    p_text:content.text, p_links:content.links, p_receipt:crypto.randomUUID(),
  });
  if (error) throw new Error("Could not save draft");
  return data === null ? null : Number(data);
}

export async function saveAssignmentDraft(
  assignmentId: string,
  rawContent: SubmissionContent
) {
  const access = await getStudentAssignment(assignmentId);
  if (!access) return { success: false, error: "access_required" } as const;
  const { user, assignment, admin } = access;

  const expectedPrefix =
    `submissions/${assignment.course_id}/${assignment.id}/${user.id}/`;

  const content =
    normalizeContent(
      rawContent,
      expectedPrefix
    );

  const { data, error } = await admin.rpc("write_assignment_submission", {
    p_assignment_id: assignment.id, p_student_id: user.id, p_content: content, p_submit: false,
  });
  if (error?.message === "ASSIGNMENT_ACCESS_REQUIRED") return { success: false, error: "access_required" } as const;
  if (error) throw new Error(error.message);
  refresh(assignmentId);
  return { success: true, status: data.status as string } as const;
}

export async function submitAssignment(assignmentId: string, rawContent: SubmissionContent) {
  const access = await getStudentAssignment(assignmentId);
  if (!access) return { success: false, error: "access_required" } as const;
  const { user, assignment, admin } = access;
  const content = normalizeContent(rawContent, `submissions/${assignment.course_id}/${assignment.id}/${user.id}/`);
  const { data, error } = await admin.rpc("write_assignment_submission", {
    p_assignment_id: assignment.id, p_student_id: user.id, p_content: content, p_submit: true,
  });
  if (error?.message === "ASSIGNMENT_ACCESS_REQUIRED") return { success: false, error: "access_required" } as const;
  if (error) throw new Error(error.message);
  refresh(assignmentId);
  return { success: true, status: data.status as string, attemptNumber: Number(data.attempt_number) } as const;
}

export async function submitAssignmentQuiz(assignmentId: string, formData: FormData) {
  const answers = formData.getAll("quiz_choice");
  if (!answers.length || answers.length > 30 ||
      answers.some((answer) => typeof answer !== "string" || !/^[0-3]$/.test(answer))) {
    return "invalid";
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_assignment_quiz", {
    p_assignment_id: assignmentId,
    p_choices: answers.map(Number),
  });
  if (error) return "unavailable";
  if (data === "submitted" || data === "already_submitted") refresh(assignmentId);
  return data as "submitted" | "already_submitted" | "invalid" | "closed" | "unavailable";
}
