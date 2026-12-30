import { useEffect, useState } from 'react';
import { Library } from 'lucide-react';

import { apiService } from '@services/api';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';

/**
 * "From Master Question Bank": shown only while the platform admin has the connection switched
 * on for this school. The questions go into this paper or test only, never into the school's
 * own Question Bank.
 */
export default function MasterBankButton({ onOpen, className, label = 'From Master Question Bank' }: { onOpen: () => void; className: string; label?: string }) {
  const [on, setOn] = useState(false);
  const schoolId = useEffectiveSchoolId();
  useEffect(() => {
    // Asked again once the school is known (a request without it is refused).
    if (!schoolId) return;
    let alive = true;
    apiService
      .getMasterQuestionBankStatus()
      .then((response) => { if (alive) setOn(Boolean(response.data?.enabled)); })
      .catch(() => { if (alive) setOn(false); });
    return () => { alive = false; };
  }, [schoolId]);
  if (!on) return null;
  return (
    <button type="button" onClick={onOpen} className={className}>
      <Library className="h-4 w-4" /> {label}
    </button>
  );
}
