# Plans on the websites

Every GT Sales website shows the plans staff keep in the CRM (Settings → Plans).
All of them work the same way, and a new website is connected the same way.

## How it works

1. The website asks `GET /api/v1/website/plans` with its site key, at most once a
   minute. A change in the CRM shows on the website within about two minutes.
2. A CRM plan belongs to the website plan whose id is in its "Website slug".
3. From the CRM come the price, on or off, the order, and the card's texts. The
   website keeps the page a plan is on, its pictures, and long legal terms.
4. If the CRM cannot be read, the website keeps showing the last plans it got.
5. If staff switch every plan off, the website shows no plans. The CRM's answer
   says `configured: true` while any plan of those types, on or off, has a "Website slug". An
   empty answer without it means the site is not set up, and the website keeps its
   last plans.

| Field in the CRM      | On the website                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------- |
| Website slug          | Links the plan to the website. Never change it                                                |
| Website headline      | Main line of the card. Until it is filled, the website's own texts show                       |
| Website name          | Second name line, where the design has one                                                    |
| Website summary       | "Best for" line                                                                               |
| Website badge         | Label or offer bar on the card                                                                |
| Website highlighted   | Makes the card stand out                                                                      |
| Website regular price | Struck-out price. Shown only when higher than the price; it must be a real price we can prove |
| Website price note    | Small line under the price                                                                    |
| Website features      | Bullet points, one per line                                                                   |
| Website details       | Full list on the plan's detail page, one per line                                             |
| Website perks         | Extra selling points, one per line                                                            |
| Website small print   | Small text under the card                                                                     |

A site needs only the fields its design shows. A price of 0 means "no price
here": the website keeps its own.

## Connect a new website

1. Create the site ([database.md](database.md#add-a-site)) and run
   [website-plan-fields.sql](../../packages/db/sql/website-plan-fields.sql) for it.
2. Add its plans in the CRM, in the site's currency, each with a "Website slug".
3. Create its site key (Settings → Integrations) with `leads:write` and the lead
   types it sells: the plan list holds only those types.
4. Copy [site-plans.ts](../../packages/contracts/src/site-plans.ts) into the
   website, unchanged. Do not write another reader.
5. Add one server-only file that calls `createSitePlanReader` with the CRM's
   address and the site key, and turns the answer into the site's own plans with
   `sellable`. USA Wide's `lib/live-plans.ts` is the shortest example.
6. Use `forPage()` for pages and `forForm()` for forms and orders. Each page with a
   plan exports `revalidate = 60` (or a cached function with that lifetime). Do
   not leave it out: a build without the site key would make the page static for
   good. Pass plans to browser components as props.
7. Give every page that lists plans a text for when there are none.
8. Test against a stand-in CRM: a changed price, a plan switched off, the last plan
   switched off (no plan may stay), a new order, and the CRM down (the last plans
   must stay).

## Change the shared file

Change it here first, run its tests, then copy it to every website listed below.
`diff` must show no difference.

| Website        | Copy                    |
| -------------- | ----------------------- |
| CanadaWide     | `lib/site-plans.ts`     |
| Get Canada Sim | `src/lib/site-plans.ts` |
| USA Wide       | `lib/site-plans.ts`     |

## What is not covered

A brand-new plan needs a place on a page in the website's code first. Sentences
in articles and offer terms are written in the website's code too.
