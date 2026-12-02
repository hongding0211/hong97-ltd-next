import cx from 'classnames'
import type React from 'react'

import styles from './SantaHat.module.css'

interface SantaHatProps {
  transform?: string
  animated?: boolean
}

export const SantaHat: React.FC<SantaHatProps> = ({
  transform,
  animated = true,
}) => (
  <g transform={transform}>
    <g className={cx(styles.hat, animated && styles.animatedHat)}>
      <path
        d="M-34 -3C-34 -36 -8 -60 13 -59C31 -58 45 -39 49 -18L26 -29C29 -19 32 -10 34 -3Z"
        fill="#dc2626"
      />
      <path
        d="M26 -29C34 -24 41 -20 49 -18C40 -12 28 -14 23 -20Z"
        fill="#b91c1c"
        opacity="0.7"
      />
      <g className={cx(styles.pom, animated && styles.animatedPom)}>
        <circle
          cx="49"
          cy="-13"
          r="11.5"
          fill="#fafafa"
          stroke="rgba(23, 23, 23, 0.2)"
          strokeWidth="2.2"
        />
      </g>
      <path
        d="M-38 -2Q0 -15 38 -2A7 7 0 0 1 38 10Q0 -3 -38 10A7 7 0 0 1 -38 -2Z"
        fill="#fafafa"
        stroke="rgba(23, 23, 23, 0.2)"
        strokeWidth="2.2"
      />
    </g>
  </g>
)

export default SantaHat
