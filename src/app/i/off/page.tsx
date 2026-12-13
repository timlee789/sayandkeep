import { Shell } from "@/components/v9/Shell";
import { helpEmail } from "@/lib/customer";

/** An invite link that is off or mistyped. */
export default function InviteOff() {
  const email = helpEmail();
  return (
    <Shell who="SayAndKeep">
      <h1>이 링크로는 들어오실 수 없어요</h1>
      <p className="k-mute">링크가 꺼졌거나 끝이 잘렸을 수 있어요. 받으신 문자의 링크를 다시 눌러 주세요.</p>
      {email && (
        <p className="k-mute">
          그래도 안 되면 <a href={`mailto:${email}`}>{email}</a>로 알려 주세요.
        </p>
      )}
    </Shell>
  );
}
