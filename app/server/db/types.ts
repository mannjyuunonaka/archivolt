export interface DbTagBadge {
  id: number;
  name: string;
  color: string;
  parent_id?: number | null;
}

export interface DbFileRow {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  filename: string;
  original_name: string | null;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  content_hash: string | null;
  width: number;
  height: number;
  aspect_ratio: number;
  duration: number;
  page_count?: number;
  thumbnail_path: string | null;
  preview_path: string | null;
  taken_at: string | null;
  mtime: number;
  is_deleted: number;
  deleted_at: string | null;
  original_path_before_trash: string | null;
  rating: number;
  is_favorite?: number;
  thumb_version?: number;
  notes: string;
  rotation: number;
  custom_order: number | null;
  stack_id?: number | null;
  stack_order?: number;
  is_stack_cover?: number;
  stack_count?: number;
  is_animated?: number;
  author?: string | null;
  source_work?: string | null;
  series_name?: string | null;
  volume_number?: number | null;
  created_at: string;
}

export interface QueriedMediaFileItem extends Partial<DbFileRow> {
  id: number;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  width: number;
  height: number;
  aspect_ratio?: number;
  page_count?: number;
  filename: string;
  taken_at: string | null;
  mtime: number;
  created_at?: string;
  tags?: number[] | DbTagBadge[];
  stack_count?: number;
  is_animated?: number;
  author?: string | null;
  source_work?: string | null;
  series_name?: string | null;
  volume_number?: number | null;
}
