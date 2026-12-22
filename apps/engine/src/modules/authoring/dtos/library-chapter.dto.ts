import { IsUUID } from "class-validator";

export class ExportLibraryChapterDto {
  @IsUUID() serverId: string;
  @IsUUID() chapterId: string;
}

export class InstallLibraryChapterDto {
  @IsUUID() libraryChapterId: string;
}
