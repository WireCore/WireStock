import Svg, { G, Path, Polygon } from 'react-native-svg';

/// The app icon (assets/wirestock.svg, without its glow), decorative.
export function Logo({ size }: { size: number }) {
	return (
		<Svg
			width={size}
			height={size}
			viewBox="-6 0 112 112"
			accessibilityElementsHidden
			importantForAccessibility="no-hide-descendants"
		>
			<Polygon
				points="50,6 93.3,31 93.3,81 50,106 6.7,81 6.7,31"
				fill="#0B0E14"
				stroke="#1A1F2A"
				strokeWidth={8}
				strokeLinejoin="round"
			/>
			<G fill="none" stroke="#FF6B3D" strokeWidth={6}>
				<Polygon
					points="50,15 85.5,35.5 85.5,76.5 50,97 14.5,76.5 14.5,35.5"
					strokeLinejoin="round"
				/>
				<Path d="M31 56 L69 56 L69 72 L31 72 Z" />
				<Path d="M50 56 L50 72" />
				<Path d="M41 56 L41 40 L59 40 L59 56" />
			</G>
		</Svg>
	);
}
