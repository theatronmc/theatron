"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { z } from "zod";
import {
  useZodForm,
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useEffect } from "react";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { useRouter } from "next/navigation";
import { ArrowRight, ServerIcon, Plus } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { ServerType, type ServerSummary } from "@apeyron-engineering/shared-types";
import { useServerDialogs } from "@/features/servers/context/servers-context";
import { useCreateServer } from "@/features/servers/api/server-lifecycle";
import { useReleaseMinecraftVersions } from "@/features/servers/api/plugin-releases";
import { useUpdateServer } from "@/api/servers";

const serverFormSchema = (nameTooShort: string, nameTooLong: string) => z.object({
  name: z.string().min(3, nameTooShort).max(100, nameTooLong),
  aiEngineUrl: z.string().refine((value) => value === "" || /^https?:\/\/\S+$/.test(value), "The AI Engine URL isn't valid"),
  declaredMinecraftVersion: z.string(),
});

type FormValues = z.infer<ReturnType<typeof serverFormSchema>>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server?: ServerSummary | null;
}

export function ServerActionDialog({ open, onOpenChange, server }: Props) {
  const t = useTranslations("ServerActionDialog");
  const router = useRouter();
  const isEdit = !!server;
  const errorMeta = { meta: { silentError: true } };
  const createServer = useCreateServer(errorMeta);
  const updateServer = useUpdateServer(errorMeta);
  const { tenantId } = useServerDialogs();
  const { data: mcVersions } = useReleaseMinecraftVersions({ enabled: open });
  const versionOptions = mcVersions ?? [];

  const form = useZodForm(serverFormSchema(t("nameTooShort"), t("nameTooLong")), {
    defaultValues: {
      name: "",
      aiEngineUrl: "",
      declaredMinecraftVersion: "",
    },
  });

  useEffect(() => {
    if (open) {
      if (server) {
        form.reset({
          name: server.name,
          // Preserve the saved value while the form has no URL input.
          aiEngineUrl: server.aiEngineUrl ?? "",
          declaredMinecraftVersion: server.declaredMinecraftVersion ?? "",
        });
      } else {
        form.reset({
          name: "",
          aiEngineUrl: "",
          declaredMinecraftVersion: "",
        });
      }
    }
  }, [open, form, server]);

  async function onSubmit(data: FormValues) {
    try {
      const input = {
        name: data.name,
        type: isEdit && server ? server.type : ServerType.PRIVATE,
        // The engine’s URL validator rejects an empty string.
        aiEngineUrl: data.aiEngineUrl ? data.aiEngineUrl : undefined,
        declaredMinecraftVersion: data.declaredMinecraftVersion || undefined,
      };
      if (isEdit && server) {
        await updateServer.mutateAsync({ id: server.id, input, tenantId });
        toast.success(t("updated"));
      } else {
        const created = await createServer.mutateAsync({ ...input, tenantId });
        toast.success(t("created"));
        // The connect route resolves only inside the caller’s own tenant.
        if (!tenantId) router.push(`/workspace/servers/${created.id}/overview`);
      }
      onOpenChange(false);
      form.reset();
    } catch (error) {
      form.setError("root", { message: error instanceof Error ? error.message : t("saveFailed") });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {isEdit ? (
                  <ServerIcon className="h-5 w-5" />
                ) : (
                  <Plus className="h-5 w-5" />
                )}
                {isEdit ? t("editTitle") : t("newTitle")}
              </DialogTitle>
              <DialogDescription>
                {isEdit ? t("editDescription") : t("newDescription")}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("nameLabel")}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder={t("namePlaceholder")}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Presence show={versionOptions.length > 0} initial={false}>
                <FormField
                  control={form.control}
                  name="declaredMinecraftVersion"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("versionLabel")}</FormLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder={t("versionPlaceholder")} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {versionOptions.map((v) => (
                            <SelectItem key={v} value={v}>
                              {v}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </Presence>
              {!isEdit && !tenantId && (
                <p className="bg-surface-raised/50 text-muted-foreground text-caption flex items-start gap-2 rounded-2xl p-3">
                  <ArrowRight className="text-foreground mt-px size-4 shrink-0" aria-hidden />
                  <span>{t("nextStep")}</span>
                </p>
              )}
            </div>

            {form.formState.errors.root && (
              <p role="alert" className="text-sm text-destructive">{form.formState.errors.root.message}</p>
            )}
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => onOpenChange(false)}
              >
                {t("cancel")}
              </Button>
              <Button
                type="submit"
                disabled={form.formState.isSubmitting}
                className="min-w-[140px]"
              >
                {form.formState.isSubmitting
                  ? t("saving")
                  : isEdit
                    ? t("saveChanges")
                    : tenantId
                      ? t("createServerPlain")
                      : t("createServer")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
