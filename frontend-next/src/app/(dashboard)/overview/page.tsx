import { fetchApiServer } from "@/lib/api-server";
import { OverviewClient } from "./overview-client";

async function getProjects() {
    const res = await fetchApiServer("/v1/projects");
    if (!res.ok) {
        console.error("Failed to fetch projects:", res.status, await res.text());
        return [];
    };
    return res.json();
}

async function getTasks() {
    const res = await fetchApiServer("/v1/tasks");
    if (!res.ok) {
        console.error("Failed to fetch tasks:", res.status, await res.text());
        return [];
    }
    return res.json();
}


export default async function OverviewPage() {
    const projects = await getProjects();
    const tasks = await getTasks();

    return <OverviewClient initialProjects={projects} initialTasks={tasks} />
}
