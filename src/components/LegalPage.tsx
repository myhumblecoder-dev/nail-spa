import type { ReactNode } from 'react'
import { Banner } from '@/components/Banner'
import { SiteFrame } from '@/components/Landing'

type Props = { studioName: string; title: string; children: ReactNode }

/**
 * A public text page (terms, privacy, support). Apple needs these URLs before
 * review; the final wording needs the owner and a lawyer, so every page says
 * plainly that it is a placeholder until then.
 */
export function LegalPage({ studioName, title, children }: Props) {
  return (
    <SiteFrame studioName={studioName}>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 pt-4 pb-14 md:pt-8">
        <h1 className="text-[2rem] leading-tight font-bold tracking-tight text-ink md:text-[2.5rem]">{title}</h1>
        <Banner variant="info">
          Placeholder: this page is a draft. The final text is being written with the studio and will replace it
          before the app launches.
        </Banner>
        <div className="flex flex-col gap-6 rounded-card border border-border bg-card p-6 md:p-8 [&_h2]:text-heading [&_h2]:text-ink [&_li]:ml-5 [&_li]:list-disc [&_p]:text-secondary [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-2 [&_ul]:text-secondary">
          {children}
        </div>
      </main>
    </SiteFrame>
  )
}
