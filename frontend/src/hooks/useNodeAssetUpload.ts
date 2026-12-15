import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../api/client";
import type { GenAudioAssetRef } from "../types";

type AssetDraft = { sampleAsset: GenAudioAssetRef | null; samplePath: string };

/** A response belongs to the node and draft that selected the file. */
export function useNodeAssetUpload<T extends AssetDraft>(
  nodeId: string, initial: T, setDraft: Dispatch<SetStateAction<T>>, failed: string
) {
  const active = useRef<AbortController | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useLayoutEffect(() => {
    setUploading(false);
    setUploadError(null);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [nodeId, initial]);

  function clearAsset() {
    active.current?.abort();
    active.current = null;
    setUploading(false);
    setUploadError(null);
    setDraft(current => ({ ...current, sampleAsset: null, samplePath: "" }));
  }

  async function handleUploadFile(file: File) {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setUploadError(null);
    setUploading(true);
    try {
      const sampleAsset = await api.uploadGenAudioAsset(file, request.signal);
      if (request.signal.aborted) return;
      setDraft(current => ({ ...current, sampleAsset, samplePath: "" }));
    } catch (error) {
      if (!request.signal.aborted) setUploadError(error instanceof Error ? error.message : failed);
    } finally {
      if (active.current === request) {
        active.current = null;
        setUploading(false);
      }
    }
  }

  return { uploading, uploadError, clearAsset, handleUploadFile };
}
