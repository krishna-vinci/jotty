import { Suspense } from "react"

import { FilterClient } from "../filter-client"

export default function NewFilterPage() {
  return (
    <Suspense fallback={null}>
      <FilterClient filterId={null} />
    </Suspense>
  )
}
