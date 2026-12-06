export interface BoneGroup {
  label: string;
  bones: Array<{ bone: string; label: string }>;
}

export const BONE_GROUPS: BoneGroup[] = [
  {
    label: 'Right arm',
    bones: [
      { bone: 'Bip01_R_UpperArm', label: 'Upper arm' },
      { bone: 'Bip01_R_Forearm', label: 'Forearm' },
      { bone: 'Bip01_R_Hand', label: 'Hand' },
    ],
  },
  {
    label: 'Left arm',
    bones: [
      { bone: 'Bip01_L_UpperArm', label: 'Upper arm' },
      { bone: 'Bip01_L_Forearm', label: 'Forearm' },
      { bone: 'Bip01_L_Hand', label: 'Hand' },
    ],
  },
  {
    label: 'Body',
    bones: [
      { bone: 'Bip01_Spine', label: 'Lower back' },
      { bone: 'Bip01_Spine1', label: 'Upper back' },
      { bone: 'Bip01_Neck', label: 'Neck' },
      { bone: 'Bip01_Head', label: 'Head' },
    ],
  },
  {
    label: 'What is held',
    bones: [
      { bone: 'Bip01_Prop1', label: 'The gun' },
      { bone: 'Bip01_Prop2', label: 'The other hand' },
    ],
  },
];

const BY_BONE = new Map(BONE_GROUPS.flatMap((g) => g.bones.map((b) => [b.bone, `${g.label}: ${b.label}`])));

export const boneLabel = (bone: string): string => BY_BONE.get(bone) ?? bone;

export const EDITABLE_BONES: string[] = BONE_GROUPS.flatMap((g) => g.bones.map((b) => b.bone));
