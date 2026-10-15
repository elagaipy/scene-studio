export const CUSTOM_PLAN_SOURCE = "complimentary" as const;

export type CustomAssignmentTerms = {
  id: string;
  planId: string;
  name: string;
  includedImages: number;
  durationDays: number;
  startsAt: Date;
  endsAt: Date;
  status: string;
};

export function isActiveCustomPlanAssignment<
  T extends Pick<CustomAssignmentTerms, "status" | "startsAt" | "endsAt">,
>(assignment: T | null | undefined, now = new Date()): assignment is T {
  return Boolean(
    assignment &&
    assignment.status === "active" &&
    assignment.startsAt.getTime() <= now.getTime() &&
    assignment.endsAt.getTime() > now.getTime(),
  );
}

export function customPlanDisplay(
  assignment: Pick<CustomAssignmentTerms, "planId" | "name" | "includedImages">,
) {
  return {
    key: `custom:${assignment.planId}`,
    name: assignment.name,
    monthlyCents: 0,
    includedImages: assignment.includedImages,
    extraImageCents: 0,
    description: "Complimentary image allowance provided by Scene Studio.",
    complimentary: true as const,
  };
}
