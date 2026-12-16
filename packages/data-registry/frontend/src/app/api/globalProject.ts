import * as z from 'zod';
import { APIOptions } from 'mod-arch-core';
import { registryApiErrorFromResponse } from '~/app/api/dataRegistry';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';

const candidateSchema = z.object({
  namespace: z.string(),
  displayName: z.string().optional(),
  description: z.string().optional(),
  phase: z.literal('Active'),
});

const selectionSchema = z.object({ namespace: z.string() });

const settingSchema = z.object({
  state: z.enum(['unset', 'selected', 'invalid']),
  projects: z.array(selectionSchema),
  uid: z.string(),
  resourceVersion: z.string(),
  invalidReason: z.string().optional(),
});

const discoverySchema = z.object({
  state: z.enum(['selected', 'unset', 'unavailable']),
  projects: z.array(selectionSchema).max(1),
}).superRefine((value, context) => {
  if ((value.state === 'selected') !== (value.projects.length === 1)) {
    context.addIssue({ code: 'custom', message: 'A project is present only when one is selected' });
  }
});

export type GlobalProjectCandidate = z.infer<typeof candidateSchema>;
export type GlobalProjectSelection = z.infer<typeof selectionSchema>;
export type GlobalProjectSetting = z.infer<typeof settingSchema>;
export type GlobalProjectDiscovery = z.infer<typeof discoverySchema>;

export type SaveGlobalProjectSettingRequest = {
  projects: GlobalProjectSelection[];
  expectedUID: string;
  expectedResourceVersion: string;
};

const globalProjectUrl = (hostPath: string, route: string) =>
  `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/global-project/${route}`;

const requestData = async <T>(
  hostPath: string,
  route: string,
  opts: APIOptions,
  dataSchema: z.ZodType<T>,
  method: 'GET' | 'PUT' = 'GET',
  body?: SaveGlobalProjectSettingRequest,
): Promise<T> => {
  const headers = new Headers(opts.headers);
  if (body) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(globalProjectUrl(hostPath, route), {
    method,
    headers,
    signal: opts.signal,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    throw await registryApiErrorFromResponse(response);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(await response.text());
  } catch {
    throw new Error('Invalid response format');
  }
  const result = z.object({ data: dataSchema }).safeParse(parsedBody);
  if (!result.success) {
    throw new Error('Invalid response format');
  }
  return result.data.data;
};

export const getGlobalProjectCandidates =
  (hostPath: string) =>
  (opts: APIOptions): Promise<GlobalProjectCandidate[]> =>
    requestData(
      hostPath,
      'candidates',
      opts,
      z.array(candidateSchema),
    );

export const getGlobalProjectSetting =
  (hostPath: string) =>
  (opts: APIOptions): Promise<GlobalProjectSetting> =>
    requestData(hostPath, 'setting', opts, settingSchema);

export const saveGlobalProjectSetting =
  (hostPath: string) =>
  (opts: APIOptions, setting: SaveGlobalProjectSettingRequest): Promise<GlobalProjectSetting> =>
    requestData(hostPath, 'setting', opts, settingSchema, 'PUT', setting);

export const getGlobalProjectDiscovery =
  (hostPath: string) =>
  (opts: APIOptions): Promise<GlobalProjectDiscovery> =>
    requestData(hostPath, 'discovery', opts, discoverySchema);
