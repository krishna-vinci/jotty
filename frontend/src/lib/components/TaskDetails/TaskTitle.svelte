<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { Input } from '$lib/components/ui/input/index.js';

  export let title: string;
  const dispatch = createEventDispatcher();

  let isEditing = false;
  let editedTitle = title;

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      save();
    } else if (e.key === 'Escape') {
      cancel();
    }
  }

  function save() {
    isEditing = false;
    if (editedTitle !== title && editedTitle.trim() !== '') {
      dispatch('update', { title: editedTitle.trim() });
    } else {
      editedTitle = title;
    }
  }

  function cancel() {
    isEditing = false;
    editedTitle = title;
  }
</script>

<div class="group relative flex w-full items-center">
  {#if isEditing}
    <Input
      type="text"
      bind:value={editedTitle}
      onkeydown={handleKeydown}
      onblur={save}
      autofocus
      class="text-lg font-semibold"
    />
  {:else}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <h2
      class="text-lg font-semibold cursor-pointer py-2 border border-transparent hover:border-border rounded px-3"
      onclick={() => (isEditing = true)}
    >
      {title}
    </h2>
  {/if}
</div>
