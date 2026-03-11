<script lang="ts">
  import { onMount } from 'svelte';

  type StatusResponse = {
    backend: string;
    database: {
      status: string;
      latency_ms?: number;
      message?: string;
    };
  };

  let status: StatusResponse | null = null;
  let error: string | null = null;
  let loading = true;

  // Use relative path to leverage the server-side proxy (hooks.server.ts)
  // This ensures requests work inside Docker and from remote clients
  const API_URL = ''; 

  // Audio Recording State
  let isRecording = false;
  let mediaRecorder: MediaRecorder | null = null;
  let audioChunks: Blob[] = [];
  let recordingResult: any = null;
  let isProcessing = false;

  onMount(async () => {
    try {
      const res = await fetch(`${API_URL}/api/status`);
      if (!res.ok) {
        throw new Error(`Request failed with status ${res.status}`);
      }
      status = await res.json();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unknown error';
    } finally {
      loading = false;
    }
  });

  async function toggleRecording() {
    if (isRecording) {
      stopRecording();
    } else {
      await startRecording();
    }
  }

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder = new MediaRecorder(stream);
      audioChunks = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunks.push(event.data);
        }
      };

      mediaRecorder.onstop = async () => {
        isProcessing = true;
        const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
        await sendAudioToBackend(audioBlob);
        
        // Stop all tracks
        stream.getTracks().forEach(track => track.stop());
      };

      mediaRecorder.start();
      isRecording = true;
      recordingResult = null;
    } catch (err) {
      console.error("Error accessing microphone:", err);
      alert("Could not access microphone.");
    }
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
      isRecording = false;
    }
  }

  async function sendAudioToBackend(audioBlob: Blob) {
    const formData = new FormData();
    formData.append('file', audioBlob, 'braindump.webm');

    try {
      const response = await fetch(`${API_URL}/v1/ingest/voice`, {
        method: 'POST',
        body: formData
      });
      
      if (!response.ok) {
        throw new Error(`Backend error: ${response.statusText}`);
      }
      
      recordingResult = await response.json();
    } catch (err) {
      console.error("Error sending audio:", err);
      recordingResult = { error: err instanceof Error ? err.message : String(err) };
    } finally {
      isProcessing = false;
    }
  }
</script>

<main class="mx-auto max-w-2xl space-y-6">
  <section class="space-y-2 text-center">
    <h1 class="text-3xl font-semibold">AetherList - Whisper Testing</h1>
    <p class="text-muted-foreground">Test the brain dump feature directly via Whisper.cpp server</p>
  </section>

  <section class="rounded-lg border p-6 flex flex-col items-center justify-center space-y-4">
    <button 
      on:click={toggleRecording}
      class="rounded-full w-24 h-24 flex items-center justify-center text-white font-bold text-xl transition-colors {isRecording ? 'bg-red-500 hover:bg-red-600 animate-pulse' : 'bg-blue-500 hover:bg-blue-600'}"
      disabled={isProcessing}
    >
      {#if isProcessing}
        <span class="text-sm">Processing...</span>
      {:else if isRecording}
        STOP
      {:else}
        REC
      {/if}
    </button>
    <p class="text-sm text-gray-500">
      {isRecording ? "Listening... click to stop" : "Click to start recording a brain dump"}
    </p>

    {#if recordingResult}
      <div class="w-full mt-4 p-4 bg-gray-50 rounded text-left overflow-auto border">
        <h3 class="font-bold mb-2">AI Draft Response:</h3>
        <pre class="text-xs">{JSON.stringify(recordingResult, null, 2)}</pre>
      </div>
    {/if}
  </section>

  {#if loading}
    <div class="rounded-lg border p-4 text-center">
      Checking backend connectivity...
    </div>
  {:else if error}
    <div class="rounded-lg border border-red-500 bg-red-50 p-4 text-red-700">
      <p class="font-semibold">Connectivity check failed</p>
      <p>{error}</p>
    </div>
  {:else if status}
    <div class="rounded-lg border p-4 space-y-3">
      <div class="flex items-center justify-between">
        <span class="font-semibold">Backend</span>
        <span class={status.backend === 'ok' ? 'text-green-600' : 'text-yellow-600'}>
          {status.backend === 'ok' ? 'Reachable ✅' : 'Degraded ⚠️'}
        </span>
      </div>

      <div class="flex items-center justify-between">
        <span class="font-semibold">Database</span>
        {#if status.database.status === 'ok'}
          <span class="text-green-600">
            Connected in {status.database.latency_ms} ms ✅
          </span>
        {:else}
          <span class="text-red-600">
            Error: {status.database.message}
          </span>
        {/if}
      </div>
    </div>
  {/if}
</main>
