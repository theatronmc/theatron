import { IsUUID } from "class-validator";

/** Export one of a server's Flow chapters into the tenant's library (Sprint 153). */
export class ExportLibraryChapterDto {
  @IsUUID() serverId: string;
  @IsUUID() chapterId: string;
}

/** Install a library chapter into a server (Sprint 153). */
export class InstallLibraryChapterDto {
  @IsUUID() libraryChapterId: string;
}
