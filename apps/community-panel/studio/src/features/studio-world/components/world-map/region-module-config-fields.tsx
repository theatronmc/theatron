"use client";

import { useTranslations } from "next-intl";
import { MODULE_TYPE } from "@apeyron-engineering/shared-types";
import {
  SchemaForm,
  useAuthoringServer,
  presentationForRegionModule,
  type RegionModuleConfigProps,
} from "@/features/authoring-kernel/public";
import { useItemCatalogue } from "@/components/minecraft/item-picker";
import { InhabitantsFolder } from "./inhabitants-folder";
import { usePopulationPage } from "./population-page-hooks";

export function RegionModuleConfig({
  descriptor,
  moduleId,
  region,
  config,
  onChange,
  roleOptions = [],
}: Readonly<RegionModuleConfigProps>) {
  const { serverId } = useAuthoringServer();
  const { catalogue } = useItemCatalogue(serverId);
  const tModules = useTranslations("FlowRegionModules");
  const isPopulation = descriptor.type === MODULE_TYPE.POPULATION;
  const presentation = presentationForRegionModule(descriptor.type, tModules);
  const population = usePopulationPage(isPopulation ? region?.key : undefined, moduleId);
  return (
    <>
      {isPopulation ? <InhabitantsFolder moduleId={moduleId} region={region} population={population} /> : null}
      <SchemaForm
        schema={descriptor.jsonSchema}
        value={config}
        onChange={onChange}
        hiddenKeys={presentation.hiddenKeys}
        presentation={presentation}
        itemCatalogue={catalogue}
        roleOptions={roleOptions}
      />
    </>
  );
}
