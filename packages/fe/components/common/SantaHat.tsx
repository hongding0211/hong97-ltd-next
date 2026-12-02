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
        d="M-34 -2C-32 -36 -9 -58 13 -57C33 -56 47 -38 49 -16L40 -14C38 -20 34 -24 29 -24C31 -16 33 -9 34 -2Z"
        fill="#dc2626"
      />
      <g className={cx(styles.pom, animated && styles.animatedPom)}>
        <circle
          cx="48"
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
