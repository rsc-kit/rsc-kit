import type { PanelUser } from '../admin/theme.js'
import { Avatar, AvatarFallback, AvatarImage } from './components/ui/avatar.js'

/** Someone's picture, or their initials. */
export function UserAvatar({ user }: { user: PanelUser }) {
  return (
    <Avatar className="size-8 rounded-lg">
      {user.avatar && <AvatarImage src={user.avatar} alt={user.name} />}
      <AvatarFallback className="rounded-lg">
        {user.name
          .split(/\s+/)
          .map((word) => word.charAt(0))
          .slice(0, 2)
          .join('')
          .toUpperCase()}
      </AvatarFallback>
    </Avatar>
  )
}
