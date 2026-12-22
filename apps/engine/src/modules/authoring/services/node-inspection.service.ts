import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import {
  CONTENT_KIND,
  inspectCompositionNode,
  summarizeCompositionNode,
  type BookPageBody,
  type FlowBookBody,
} from "@apeyron-engineering/shared-types";
import { CompositionComponentRepository } from "engine/modules/authoring/database/repositories/composition-component.repository.ts";
import { ServerCompositionRepository } from "engine/modules/authoring/database/repositories/server-composition.repository.ts";
import type { NodeListQueryDto } from "engine/modules/authoring/dtos/node-inspection.dto.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

@Injectable()
export class NodeInspectionService {
  constructor(
    private readonly components: CompositionComponentRepository,
    private readonly compositions: ServerCompositionRepository,
  ) {}

  private async read(compositionId: string, pageId: string) {
    if (!(await this.compositions.findById(compositionId))) throw new NotFoundException("Composition not found");
    const rows = await this.components.findByCompositionKeys(compositionId, [
      "server:flow-book",
      `flow-page:${pageId}`,
    ]);
    const book = rows.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK);
    const page = rows.find((row) => row.kind === CONTENT_KIND.FLOW_PAGE);
    if (!book || !page || !(book.body as FlowBookBody).pages.some((entry) => entry.id === pageId))
      throw new NotFoundException("Page not found");
    return { page, book, body: page.body as BookPageBody };
  }

  async list(compositionId: string, pageId: string, query: NodeListQueryDto) {
    const { page, book, body } = await this.read(compositionId, pageId);
    const filter = { nodeType: query.nodeType ?? null, search: query.search?.trim().toLowerCase() ?? "" };
    let after = "";
    if (query.cursor) {
      let cursor: Record<string, unknown>;
      try {
        cursor = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
        if (
          !cursor ||
          typeof cursor !== "object" ||
          cursor.pageId !== pageId ||
          cursor.compositionId !== compositionId ||
          cursor.nodeType !== filter.nodeType ||
          cursor.search !== filter.search ||
          typeof cursor.after !== "string" ||
          !Number.isInteger(cursor.revision)
        )
          throw new Error();
      } catch {
        throw new BadRequestException({
          code: "node-inspection.cursor-invalid",
          message: "Invalid cursor for this search.",
        });
      }
      if (cursor.revision !== page.lockVersion)
        throw new ConflictException({
          code: "node-inspection.stale",
          message: "The page has changed. Restart the search.",
        });
      after = cursor.after;
    }
    const nodes = body.nodes
      .map(summarizeCompositionNode)
      .filter(
        (node) =>
          node.id > after &&
          (!filter.nodeType || node.nodeType === filter.nodeType) &&
          (!filter.search ||
            `${node.label} ${node.id} ${node.stableKeys.map((entry) => entry.key).join(" ")}`
              .toLowerCase()
              .includes(filter.search)),
      )
      .sort((a, b) => compareCodeUnits(a.id, b.id));
    const items = nodes.slice(0, query.limit),
      tail = items.at(-1);
    return {
      pageId,
      pageRevision: page.lockVersion,
      bookRevision: book.lockVersion,
      items,
      nextCursor:
        nodes.length > query.limit && tail
          ? Buffer.from(
              JSON.stringify({ compositionId, pageId, revision: page.lockVersion, ...filter, after: tail.id }),
            ).toString("base64url")
          : null,
    };
  }

  async inspect(compositionId: string, pageId: string, nodeId: string) {
    const { page, book, body } = await this.read(compositionId, pageId);
    const result = inspectCompositionNode(body, nodeId);
    if (!result) throw new NotFoundException("Node not found");
    return { pageId, pageRevision: page.lockVersion, bookRevision: book.lockVersion, ...result };
  }
}
