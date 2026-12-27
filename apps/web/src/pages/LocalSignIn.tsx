import { useQueryClient } from '@tanstack/react-query';
import { getConfig } from '../lib/config';
import { chooseLocalPerson } from '../lib/devAuth';
import { Landing } from './Landing';

/** Local demo only: pick who to be. Shown instead of the real sign-in when config.json offers demo people. */
export function LocalSignIn() {
  const qc = useQueryClient();
  const cfg = getConfig();
  return (
    <Landing>
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h2 className="text-[22px] font-semibold">Viking demo on this computer</h2>
        <p className="text-[16px] text-muted">Demo data for Mahanadi Roadlines. Choose who to sign in as; each person sees what their role allows.</p>
      </div>
      <ul className="flex flex-col divide-y divide-rule border-y border-rule">
        {cfg.devPeople!.map((p) => (
          <li key={p.token}>
            <button
              type="button"
              className="flex w-full items-baseline justify-between gap-4 py-3 text-left hover:bg-paper focus-visible:outline-2 focus-visible:outline-route"
              onClick={() => {
                chooseLocalPerson(p.token);
                void qc.invalidateQueries({ queryKey: ['me'] });
              }}
            >
              <span className="text-[17px] font-medium">{p.label}</span>
              <span className="text-[15px] text-muted">{p.role}</span>
            </button>
          </li>
        ))}
      </ul>
      {cfg.devDrivers?.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-[18px] font-semibold">Driver app</h2>
          <p className="text-[15px] text-muted">
            Open <a className="text-route underline" href="/driver">/driver</a> and sign in with company code {cfg.devDrivers[0]!.companyCode}:
          </p>
          <table className="text-[15px]">
            <tbody>
              {cfg.devDrivers.map((d) => (
                <tr key={d.employeeCode}>
                  <td className="py-0.5 pr-4">{d.name}</td>
                  <td className="pr-4 tabular-nums">{d.employeeCode}</td>
                  <td className="tabular-nums">PIN {d.pin}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
    </Landing>
  );
}
