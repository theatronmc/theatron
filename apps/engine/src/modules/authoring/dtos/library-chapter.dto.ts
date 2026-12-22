import { IsUUID } from "class-validator";

export class InstallLibraryChapterDto {
  @IsUUID() libraryChapterId: string;
}
