// The shade a painted cliff casts on the ground at its foot: the translucent pixels of its art, blended as painted over
// the ground (and over the sea), behind whatever stands there.
Shader "World/CliffShade"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Colour", 2D) = "white" {}
        [NoScaleOffset] _NormalTex ("Normals (east, north, up)", 2D) = "gray" {}
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent+1" }
        Blend SrcAlpha OneMinusSrcAlpha
        ZWrite Off
        Cull Off

        Pass
        {
            Name "PixelCliffShade"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "CliffArt.hlsl"

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                clip(min(color.a - 0.001, 0.999 - color.a));
                return half4(CliffLit(color.rgb, input), color.a);
            }
            ENDHLSL
        }
    }
}
