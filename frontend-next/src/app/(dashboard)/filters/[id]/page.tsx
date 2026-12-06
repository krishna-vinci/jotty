import { Suspense } from "react"
import { notFound } from "next/navigation"

import { FilterClient } from "../filter-client"

export default async function FilterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const filterId = Number(id)
  if (!Number.isInteger(filterId) || filterId <= 0) notFound()
  return (
    <Suspense fallback={null}>
      <FilterClient filterId={filterId} />
    </Suspense>
  )
}
