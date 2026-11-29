import { randomUUID } from "node:crypto";

export type ClipSpec = {
  path: string;
  /** seconds on the timeline; defaults to duration */
  start?: number;
  /** seconds; default 5 */
  duration?: number;
  /** "video" | "photo" */
  type?: "video" | "photo";
  /** source in-point in seconds */
  sourceStart?: number;
  width?: number;
  height?: number;
  volume?: number;
};

export type TextSpec = {
  text: string;
  /** seconds on the timeline */
  start: number;
  /** seconds */
  duration: number;
  fontSize?: number;
  /** "#RRGGBB" */
  color?: string;
  /** -1 top .. 1 bottom */
  y?: number;
};

export type DraftSpec = {
  name: string;
  width?: number;
  height?: number;
  fps?: number;
  ratio?: string;
  /** OS recorded in the draft's platform markers */
  os?: "windows" | "mac";
  clips: ClipSpec[];
  texts?: TextSpec[];
};

const US = 1_000_000;
const APP_VERSION = "9.3.0";

function us(seconds: number): number {
  return Math.max(0, Math.round(seconds * US));
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function ratioLabel(width: number, height: number, given?: string): string {
  if (given) return given;
  if (width === height) return "1:1";
  if (width > height) return "16:9";
  if (height / width > 1.6) return "9:16";
  return "4:5";
}

type Material = Record<string, unknown> & { id?: string };

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function findMaterial(draft: any, id: string): { list: Material[]; item: Material } | null {
  for (const list of Object.values(draft.materials) as unknown[]) {
    if (!Array.isArray(list)) continue;
    const item = (list as Material[]).find((m) => m && m.id === id);
    if (item) return { list: list as Material[], item };
  }
  return null;
}

/** Clone every companion material referenced by a segment so segments don't share state. */
function cloneCompanions(draft: any, refs: string[]): string[] {
  const map = new Map<string, string>();
  for (const ref of refs) {
    const found = findMaterial(draft, ref);
    if (!found) continue;
    const clone = deepClone(found.item);
    clone.id = randomUUID();
    found.list.push(clone);
    map.set(ref, clone.id as string);
  }
  return refs.map((r) => map.get(r) ?? r);
}

const BASE_VIDEO_MATERIAL = {
  type: "video",
  category_id: "",
  category_name: "local",
  check_flag: 7,
  crop: {
    lower_left_x: 0,
    lower_left_y: 1,
    lower_right_x: 1,
    lower_right_y: 1,
    upper_left_x: 0,
    upper_left_y: 0,
    upper_right_x: 1,
    upper_right_y: 0
  },
  has_audio: true,
  extra_type_option: 0,
  formula_id: "",
  freeze: null,
  intensifies_audio_path: "",
  intensifies_path: "",
  is_ai_generate_content: false,
  is_copyright: false,
  is_text_edit_overdub: false,
  is_unified_beauty_mode: false,
  local_id: "",
  material_url: "",
  media_path: "",
  object_locked: null,
  origin_material_id: "",
  request_id: "",
  reverse_path: "",
  source_platform: 0,
  stable: { matrix_path: "", stable_level: 0, time_range: { duration: 0, start: 0 } },
  team_id: "",
  video_algorithm: {
    algorithms: [],
    deflicker: null,
    motion_blur_config: null,
    noise_reduction: null,
    path: "",
    quality_enhance: null,
    time_range: null
  }
};

const VIDEO_EXTRA_MATERIALS = (): Array<{ key: string; material: Material }> => [
  {
    key: "speeds",
    material: { id: randomUUID(), type: "speed", speed: 1, mode: 0, curve_speed: null }
  },
  {
    key: "sound_channel_mappings",
    material: { id: randomUUID(), type: "sound_channel_mapping", audio_channel_mapping: 0, is_config_open: false }
  },
  {
    key: "canvases",
    material: {
      id: randomUUID(),
      type: "canvas_color",
      album_image: "",
      blur: 0,
      color: "",
      image: "",
      image_id: "",
      image_name: "",
      source_platform: 0,
      team_id: ""
    }
  },
  {
    key: "audio_fades",
    material: { id: randomUUID(), type: "audio_fade", fade_in_duration: 0, fade_out_duration: 0 }
  }
];

function segmentBase(materialId: string, startUs: number, durationUs: number, sourceStartUs: number) {
  return {
    id: randomUUID(),
    material_id: materialId,
    raw_segment_id: randomUUID(),
    target_timerange: { start: startUs, duration: durationUs },
    source_timerange: { start: sourceStartUs, duration: durationUs },
    speed: 1,
    volume: 1,
    visible: true,
    reverse: false,
    clip: {
      alpha: 1,
      rotation: 0,
      scale: { x: 1, y: 1 },
      transform: { x: 0, y: 0 },
      flip: { horizontal: false, vertical: false }
    },
    render_index: 0,
    track_render_index: 0,
    track_attribute: 0,
    extra_material_refs: [] as string[],
    common_keyframes: [],
    keyframe_refs: []
  };
}

export function buildDraft(spec: DraftSpec): {
  draftContent: Record<string, unknown>;
  metaInfo: Record<string, unknown>;
} {
  const width = spec.width ?? 1080;
  const height = spec.height ?? 1920;
  const fps = spec.fps ?? 30;
  const ratio = ratioLabel(width, height, spec.ratio);
  const now = Date.now();

  const draft: any = {
    id: randomUUID(),
    name: spec.name,
    duration: 0,
    fps,
    version: 360000,
    new_version: "177.0.0",
    draft_type: "video",
    source: "default",
    color_space: 0,
    render_index_track_mode_on: true,
    free_render_index_mode_on: false,
    canvas_config: { width, height, ratio, background: null },
    platform: { app_source: "cc", app_version: APP_VERSION, os: spec.os ?? "windows" },
    last_modified_platform: { app_id: 359289, app_source: "cc", app_version: APP_VERSION, os: spec.os ?? "windows" },
    create_time: 0,
    update_time: 0,
    materials: {
      videos: [] as Material[],
      audios: [] as Material[],
      texts: [] as Material[],
      stickers: [] as Material[],
      video_effects: [] as Material[],
      transitions: [] as Material[],
      masks: [] as Material[],
      chromas: [] as Material[],
      audio_fades: [] as Material[],
      audio_effects: [] as Material[],
      canvases: [] as Material[],
      speeds: [] as Material[],
      sound_channel_mappings: [] as Material[],
      vocal_separations: [] as Material[],
      placeholders: [] as Material[],
      common_mask: [] as Material[],
      placeholder_infos: [] as Material[],
      material_colors: [] as Material[]
    },
    keyframes: { adjusts: [], audios: [], effects: [], filters: [], handwrites: [], stickers: [], texts: [], videos: [] },
    tracks: [] as unknown[],
    extra_info: null
  };

  // ---- video track -------------------------------------------------------
  const videoSegments: unknown[] = [];
  const registered: Material[] = [];
  let cursor = 0;

  for (const clip of spec.clips) {
    const durationSec = clip.duration ?? 5;
    const startSec = clip.start ?? cursor;
    const sourceStartSec = clip.sourceStart ?? 0;

    const localMaterialId = randomUUID();
    const material: Material = {
      ...deepClone(BASE_VIDEO_MATERIAL),
      id: randomUUID(),
      path: clip.path,
      material_name: clip.path.split(/[\\/]/).pop() || clip.path,
      type: clip.type === "photo" ? "photo" : "video",
      duration: us(durationSec + sourceStartSec),
      width: clip.width ?? 1920,
      height: clip.height ?? 1080,
      local_material_id: localMaterialId,
      has_audio: clip.type === "photo" ? false : true
    };
    draft.materials.videos.push(material);

    const seg = segmentBase(
      material.id as string,
      us(startSec),
      us(durationSec),
      us(sourceStartSec)
    );
    seg.volume = clip.volume ?? 1;
    seg.render_index = 14000;
    for (const { key, material: companion } of VIDEO_EXTRA_MATERIALS()) {
      draft.materials[key].push(companion);
      seg.extra_material_refs.push(companion.id as string);
    }
    videoSegments.push(seg);

    registered.push({
      ai_group_type: "",
      create_time: -1,
      duration: us(durationSec + sourceStartSec),
      enter_from: 0,
      extra_info: material.material_name,
      file_Path: clip.path,
      height: material.height,
      id: localMaterialId,
      import_time: -1,
      import_time_ms: -1,
      item_source: 1,
      material_color_tag: "",
      md5: "",
      metetype: clip.type === "photo" ? "photo" : "video",
      roughcut_time_range: { duration: -1, start: -1 },
      sub_time_range: { duration: -1, start: -1 },
      type: 0,
      width: material.width
    });

    cursor = Math.max(cursor, startSec + durationSec);
  }

  if (videoSegments.length) {
    draft.tracks.push({
      id: randomUUID(),
      type: "video",
      segments: videoSegments,
      flag: 0,
      attribute: 0,
      name: "",
      is_default_name: true
    });
  }

  // ---- text track --------------------------------------------------------
  const textSegments: unknown[] = [];
  for (const t of spec.texts ?? []) {
    const fontSize = t.fontSize ?? 15;
    const color = t.color ?? "#FFFFFF";
    const rgb = hexToRgb(color);
    const content = JSON.stringify({
      styles: [
        {
          range: [0, t.text.length],
          size: fontSize,
          bold: false,
          italic: false,
          underline: false,
          fill: {
            alpha: 1,
            content: { render_type: "solid", solid: { alpha: 1, color: rgb } }
          }
        }
      ],
      text: t.text
    });

    const material: Material = {
      id: randomUUID(),
      type: "text",
      content,
      alignment: 1,
      font_size: fontSize,
      text_color: color,
      typesetting: 0,
      letter_spacing: 0,
      line_spacing: 0.02,
      line_feed: 1,
      line_max_width: 0.82,
      force_apply_line_max_width: false,
      check_flag: 7,
      fixed_width: -1,
      fixed_height: -1
    };
    draft.materials.texts.push(material);

    const seg = segmentBase(material.id as string, us(t.start), us(t.duration), 0);
    seg.render_index = 15000;
    seg.clip.transform = { x: 0, y: t.y ?? 0 };
    // text segments carry their own minimal companions
    const textExtras = [
      { id: randomUUID(), type: "audio_fade", fade_in_duration: 0, fade_out_duration: 0 }
    ];
    for (const e of textExtras) draft.materials.audio_fades.push(e);
    seg.extra_material_refs = textExtras.map((e) => e.id);
    textSegments.push(seg);

    cursor = Math.max(cursor, t.start + t.duration);
  }

  if (textSegments.length) {
    draft.tracks.push({
      id: randomUUID(),
      type: "text",
      segments: textSegments,
      flag: 0,
      attribute: 0,
      name: "",
      is_default_name: true
    });
  }

  draft.duration = us(cursor);

  const folderName = `${spec.name.replace(/[^\w\- ]+/g, "").trim() || "CapCut Draft"}`.slice(0, 60);
  const metaInfo: Record<string, unknown> = {
    draft_cover: "",
    draft_fold_path: "",
    draft_id: draft.id,
    draft_is_ai_shorts: false,
    draft_is_invisible: false,
    draft_json_file: "draft_content.json",
    draft_name: spec.name,
    draft_new_version: "177.0.0",
    draft_root_path: "",
    draft_timeline_materials_size: 0,
    tm_draft_create: now * 1000,
    tm_draft_modified: now * 1000,
    tm_draft_removed: 0,
    tm_duration: 0,
    draft_materials: [{ type: 0, value: registered }],
    draft_folder_name: folderName
  };

  return { draftContent: draft, metaInfo };
}

export function draftFileMap(spec: DraftSpec): Record<string, string> {
  const { draftContent, metaInfo } = buildDraft(spec);
  const json = JSON.stringify(draftContent);
  return {
    "draft_content.json": json,
    "draft_info.json": json,
    "draft_meta_info.json": JSON.stringify(metaInfo, null, 2)
  };
}
